"""Recognize Portuguese speech and derive frame timings with a pinned CTC model."""
import argparse
import json
import math
from pathlib import Path
import subprocess

from .voice_intelligibility import verify_local_model, words
from .voice_preflight import save_receipt


def decode_runs(logits, vocabulary, blank):
    import numpy as np

    # Collapse repeating frame labels, retaining the strongest posterior per token.
    probabilities = np.exp(logits - logits.max(axis=-1, keepdims=True))
    probabilities /= probabilities.sum(axis=-1, keepdims=True)
    labels = probabilities.argmax(axis=-1)
    tokens = []
    previous = None
    for frame, label in enumerate(labels):
        confidence = float(probabilities[frame, label])
        if label == previous:
            if label != blank and tokens:
                tokens[-1][1] = max(tokens[-1][1], confidence)
                tokens[-1][3] = frame + 1
            continue
        previous = label
        if label != blank:
            tokens.append([vocabulary[int(label)], confidence, frame, frame + 1])
    return tokens


def decode_greedy(logits, vocabulary, blank):
    return decoded_text(decode_runs(logits, vocabulary, blank))


def decoded_text(tokens):
    transcript = "".join(token for token, *_ in tokens).replace("|", " ").strip()
    confidence = min((score for token, score, *_ in tokens if token != "|"), default=0.0)
    return transcript, confidence


def frame_word_timings(tokens, frame_seconds, duration):
    """Use the actual emitted character frames to bound each recognized word."""
    groups = []
    current = []
    for token in tokens:
        if token[0] == "|":
            if current:
                groups.append(current)
                current = []
        else:
            current.append(token)
    if current:
        groups.append(current)
    timings = []
    for group in groups:
        word = "".join(token[0] for token in group)
        # A two-token punctuation split cannot be inferred from these frames.
        if len(words(word)) != 1:
            return []
        start = round(group[0][2] * frame_seconds, 3)
        end = round(min(duration, group[-1][3] * frame_seconds), 3)
        if end <= start or timings and start < timings[-1]["end"]:
            return []
        timings.append({"word": word, "start": start, "end": end})
    return timings


def validate(model_path, report, ffmpeg, sentences=False):
    import numpy as np
    import onnxruntime as ort

    verify_local_model(model_path)
    vocabulary = {index: token for token, index in json.loads((model_path / "vocab.json").read_text()).items()}
    configuration = json.loads((model_path / "config.json").read_text())
    preprocessor = json.loads((model_path / "preprocessor_config.json").read_text())
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    model = ort.InferenceSession(str(model_path / "model.onnx"), sess_options=options, providers=["CPUExecutionProvider"])
    input_names = {item.name for item in model.get_inputs()}
    items = json.loads(report.read_text())
    covered = set()
    for index, item in enumerate(items):
        if item["kind"] != ("example" if sentences else "word"):
            raise ValueError("Unexpected CTC validation item type")
        identities = {(match["sense"], match["locale"], match["kind"], match["text"]) for match in item["matches"]}
        if identities and identities <= covered:
            item["skipped"] = "Already validated another recording of this exact item in this pass"
            continue
        pcm = subprocess.check_output([ffmpeg, "-loglevel", "error", "-i", item["file"], "-ac", "1",
                                       "-ar", str(preprocessor["sampling_rate"]), "-f", "f32le", "-"])
        samples = np.frombuffer(pcm, dtype="<f4")
        if not len(samples) or not np.isfinite(samples).all():
            raise ValueError("Invalid audio samples")
        if preprocessor.get("do_normalize"):
            samples = (samples - samples.mean()) / np.sqrt(samples.var() + 1e-7)
        inputs = {"input_values": samples[None, :].astype(np.float32)}
        if "attention_mask" in input_names:
            inputs["attention_mask"] = np.ones_like(inputs["input_values"], dtype=np.int64)
        logits = model.run(None, inputs)[0][0]
        tokens = decode_runs(logits, vocabulary, configuration["pad_token_id"])
        transcript, confidence = decoded_text(tokens)
        exact = bool(words(item["text"])) and words(transcript) == words(item["text"]) and "<" not in transcript and confidence >= 0.65
        timings = []
        if exact and sentences:
            frame_seconds = math.prod(configuration["conv_stride"]) / preprocessor["sampling_rate"]
            timings = frame_word_timings(tokens, frame_seconds, len(samples) / preprocessor["sampling_rate"])
            if len(timings) != len(words(item["text"])):
                timings = []
        item.update(recognised=transcript, exact=exact, confidence=round(confidence, 4), timings=timings)
        if exact and (not sentences or timings):
            covered.update(identities)
        if (index + 1) % 25 == 0:
            save_receipt(report, items)
    save_receipt(report, items)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--ffmpeg", required=True)
    parser.add_argument("--sentences", action="store_true")
    args = parser.parse_args()
    validate(args.model, args.report, args.ffmpeg, args.sentences)
