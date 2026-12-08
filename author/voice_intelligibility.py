"""Check whether a local recognizer recovers the words in voice evaluation samples."""

from argparse import ArgumentParser
from collections import Counter
import json
from pathlib import Path
import re
import subprocess
import unicodedata

from .voice_preflight import hash_file


def words(text):
    normalized = unicodedata.normalize("NFC", text).casefold().replace("’", "'")
    # Optional apostrophes in stylized contractions carry no segmental contrast
    # here. Preserve accents and all ordinary word boundaries.
    return re.findall(r"[^\W_]+", normalized.replace("'", ""))


def word_errors(expected, actual):
    prior = list(range(len(actual) + 1))
    for index, reference in enumerate(expected, 1):
        current = [index]
        for j, recognized in enumerate(actual, 1):
            current.append(min(current[-1] + 1, prior[j] + 1, prior[j-1] + int(reference != recognized)))
        prior = current
    return prior[-1]


def verify_local_model(model_path):
    source = json.loads((model_path / "sources.json").read_text())
    for item in source["files"]:
        path = model_path / item["name"]
        if path.parent != model_path or path.stat().st_size != item["bytes"] or hash_file(path) != item["sha256"]:
            raise ValueError(f"Local speech-model checksum mismatch: {item['name']}")
    return source


def evaluate(manifest, audio_path, model_path, ffmpeg):
    import numpy as np
    from faster_whisper import WhisperModel

    source = verify_local_model(model_path)
    model = WhisperModel(str(model_path), device="cpu", compute_type="int8",
                         cpu_threads=4, local_files_only=True)
    records, counts = [], Counter()
    for sample in manifest["samples"]:
        clip = audio_path / sample["asset"]
        if clip.parent != audio_path or hash_file(clip) != sample["output_sha256"]:
            raise ValueError(f"Voice sample checksum mismatch: {sample['id']}")
        pcm = subprocess.run([str(ffmpeg), "-hide_banner", "-loglevel", "error", "-i", str(clip),
                            "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                             check=True, stdout=subprocess.PIPE).stdout
        samples = np.frombuffer(pcm, dtype="<f4")
        if not len(samples) or not np.isfinite(samples).all():
            raise ValueError(f"{sample['id']} decoded to invalid speech samples")
        segments, _ = model.transcribe(samples, language="pt", task="transcribe", beam_size=5,
            condition_on_previous_text=False, vad_filter=False)
        transcript = "".join(segment.text for segment in segments).strip()
        expected, recognized = words(sample["text"]), words(transcript)
        errors = word_errors(expected, recognized)
        counts["samples"] += 1
        counts["exact_word_matches"] += int(errors == 0)
        counts["expected_words"] += len(expected)
        counts["word_errors"] += errors
        records.append({
            "sample_id": sample["id"], "locale": sample["locale"], "text": sample["text"],
            "asr_output": transcript, "audio_sha256": sample["output_sha256"],
            "expected_words": len(expected), "word_errors": errors,
            "result": "exact_word_match" if not errors else "needs_listening",
        })
    return {
        "model": source["repository"], "model_revision": source["revision"], "language": "pt",
        "model_input": "local MP3 evaluation clips; no reference text supplied to recognizer",
        "counts": dict(counts), "samples": records, "pronunciation_review": "pending",
    }


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--audio", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--ffmpeg", type=Path, required=True)
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text())
    print(json.dumps(evaluate(manifest, args.audio, args.model, args.ffmpeg), indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
