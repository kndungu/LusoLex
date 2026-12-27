"""Generate bounded, zero-fee local voice samples and verify the actual MP3 files."""

from argparse import ArgumentParser
from array import array
from hashlib import sha256
import fcntl
from importlib.metadata import version
import json
from math import log10, sqrt
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import wave

VOICE_CODES = {"pt_BR": "pt-BR", "pt_PT": "pt-PT"}
SAMPLE_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,59}\Z")
PEAK_TARGET = 10 ** (-1.5 / 20) * 32767
RMS_TARGET = 10 ** (-22 / 20) * 32767
MAX_VOICE_SAMPLES = 10


def hash_file(path):
    with path.open("rb") as stream:
        return sha256(stream.read()).hexdigest()


def wav_samples(path):
    with wave.open(str(path), "rb") as reader:
        if reader.getnchannels() != 1 or reader.getsampwidth() != 2 or not reader.getnframes():
            raise ValueError("Expected nonempty 16-bit mono audio")
        rate = reader.getframerate()
        samples = array("h", reader.readframes(reader.getnframes()))
    if sys.byteorder != "little":
        samples.byteswap()
    return rate, samples


def measures(rate, samples):
    if not samples or not rate:
        raise ValueError("Decoded audio is empty")
    peak = max(abs(value) for value in samples)
    rms = sqrt(sum(value * value for value in samples) / len(samples))
    if not peak or not rms or len(samples) / rate < 0.12:
        raise ValueError("Decoded audio is silent or shorter than 120 ms")
    if peak >= 32767:
        raise ValueError("Decoded audio clips")
    return {
        "sample_rate_hz": rate, "duration_ms": round(len(samples) * 1000 / rate),
        "peak_dbfs": round(20 * log10(peak / 32768), 2),
        "rms_dbfs": round(20 * log10(rms / 32768), 2),
    }


def normalize_wav(original, destination):
    rate, samples = wav_samples(original)
    measures(rate, samples)
    # Keep quiet consonants near the boundaries. The threshold only finds the
    # outer sustained speech envelope; internal silences are kept intact.
    threshold = 32768 * 10 ** (-48 / 20)
    active = [index for index, value in enumerate(samples) if abs(value) >= threshold]
    if not active:
        raise ValueError("No speech envelope exceeded the quiet-signal threshold")
    pad = round(rate * 0.09)
    bounded = samples[max(0, active[0] - pad):min(len(samples), active[-1] + pad + 1)]
    peak = max(abs(value) for value in bounded)
    rms = sqrt(sum(value * value for value in bounded) / len(bounded))
    gain = min(RMS_TARGET / rms, PEAK_TARGET / peak)
    adjusted = array("h", (round(value * gain) for value in bounded))
    if sys.byteorder != "little":
        adjusted.byteswap()
    with wave.open(str(destination), "wb") as writer:
        writer.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        writer.writeframes(adjusted.tobytes())


def voice_files(models, name, locale):
    voice = models / f"{name}.onnx"
    config_path = models / f"{name}.onnx.json"
    config = json.loads(config_path.read_text())
    name_code = name.split("-")[0]
    code = config.get("language", {}).get("code") or name_code
    # Some European Portuguese exports use the generic language code with
    # eSpeak's European Portuguese voice ID. Keep requiring the named locale.
    if code == "pt" and config.get("espeak", {}).get("voice") == "pt":
        code = "pt_PT"
    if VOICE_CODES.get(code) != locale or VOICE_CODES.get(name_code) != locale:
        raise ValueError(f"{name} cannot be used for {locale}")
    return voice, config_path


def save_receipt(path, receipt):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as stream:
        staged = Path(stream.name)
        json.dump(receipt, stream, indent=2, ensure_ascii=False)
        stream.write("\n")
    staged.replace(path)


def run(jobs, models, output):
    import imageio_ffmpeg
    import onnxruntime
    from piper_tts import PiperVoice, SynthesisConfig
    from .decisions import canonical

    onnxruntime.disable_telemetry_events()
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    ffmpeg_version = imageio_ffmpeg.get_ffmpeg_version()
    voices = {}
    output.mkdir(parents=True, exist_ok=True)
    records = []
    for job in jobs:
        sample_id = job["id"]
        name = job["voice"]
        locale = job["locale"]
        text = job["text"].strip()
        if not SAMPLE_ID.fullmatch(sample_id) or not text or len(text) > 400:
            raise ValueError("Invalid sample ID or text")
        if not re.fullmatch(r"pt_(?:BR|PT)-[A-Za-z0-9ã-]+", name):
            raise ValueError("Unknown voice name format")
        model_path, config_path = voice_files(models, name, locale)
        pace = job.get("length_scale", 1.0)
        if pace not in (1.0, 1.12):
            raise ValueError("Unsupported speech rate")
        recipe = {
            "id": sample_id, "locale": locale, "voice": name, "role": job["role"], "text": text,
            "model_sha256": hash_file(model_path), "config_sha256": hash_file(config_path),
            "piper_version": version("piper-tts"), "ffmpeg_version": ffmpeg_version,
            "length_scale": pace, "synthesis_volume": 0.8, "codec": "MP3", "bitrate_kbps": 80, "channels": 1,
            "signal_profile": "trim-48dbfs-pad90ms_rms-22dbfs_peak-1.5dbfs",
        }
        override = job.get("phonemes")
        synthesis_text = text
        if override is not None:
            if not isinstance(override, str) or not override.strip() or len(override) > 160 or any(
                char in override for char in "[]\n\r"
            ):
                raise ValueError("Invalid reference-target phoneme override")
            recipe["phoneme_override"] = override
            target = job.get("override_target")
            if target is None:
                synthesis_text = f"[[{override}]]"
            else:
                if not isinstance(target, str) or not target.strip():
                    raise ValueError("Invalid override target")
                pattern = r"(?<!\w)" + re.escape(target) + r"(?!\w)"
                synthesis_text, changed = re.subn(pattern, lambda _: f"[[{override}]]", text)
                if changed != 1:
                    raise ValueError("Expected one exact override target in the sample text")
                recipe["phoneme_override_target"] = target
        recipe_hash = sha256(canonical(recipe)).hexdigest()
        asset = output / f"{sample_id}-{recipe_hash[:10]}.mp3"
        receipt_path = asset.with_suffix(".json")
        if receipt_path.is_file():
            receipt = json.loads(receipt_path.read_text())
            if receipt["recipe_sha256"] != recipe_hash or receipt["output_sha256"] != hash_file(asset):
                raise ValueError("Existing audio or recipe hash changed")
            records.append({**receipt, "reused": True})
            continue
        if asset.exists():
            raise ValueError("Existing audio has no receipt. Reconcile before generating again.")
        if name not in voices:
            voices[name] = PiperVoice.load(model_path, config_path=config_path)
        if override:
            phonemized = voices[name].phonemize(synthesis_text)
            if not phonemized or any(
                phoneme not in voices[name].config.phoneme_id_map
                for sentence in phonemized for phoneme in sentence
            ):
                raise ValueError(f"{sample_id}: voice does not support a supplied phoneme")
        with tempfile.TemporaryDirectory(dir=output, prefix=".audio-stage-") as work:
            folder = Path(work)
            generated, normalized, encoded, decoded = (folder / f for f in ("raw.wav", "normalized.wav", "final.mp3", "decoded.wav"))
            with wave.open(str(generated), "wb") as wav:
                voices[name].synthesize_wav(synthesis_text, wav, syn_config=SynthesisConfig(length_scale=pace, volume=0.8))
            normalize_wav(generated, normalized)
            subprocess.run([ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(normalized),
                            "-ac", "1", "-b:a", "80k", "-codec:a", "libmp3lame", str(encoded)], check=True)
            subprocess.run([ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(encoded),
                            "-acodec", "pcm_s16le", str(decoded)], check=True)
            stats = measures(*wav_samples(decoded))
            receipt = {**recipe, **stats, "recipe_sha256": recipe_hash, "output_sha256": hash_file(encoded),
                       "asset": asset.name, "bytes": encoded.stat().st_size, "technical_review": "passed",
                       "pronunciation_review": "pending", "usage": "private evaluation sample"}
            encoded.replace(asset)
            save_receipt(receipt_path, receipt)
        records.append({**receipt, "reused": False})
    return records


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=Path, required=True)
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    jobs = json.loads(args.jobs.read_text())
    if not 1 <= len(jobs) <= MAX_VOICE_SAMPLES or len({job["id"] for job in jobs}) != len(jobs):
        raise ValueError(f"Provide 1–{MAX_VOICE_SAMPLES} distinct voice samples")
    if not args.apply:
        print(json.dumps({"applied": False, "jobs": len(jobs), "paid_calls": 0}))
        return
    args.output.mkdir(parents=True, exist_ok=True)
    with (args.output / ".preflight.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        samples = run(jobs, args.models, args.output)
    print(json.dumps({"applied": True, "paid_calls": 0, "samples": samples}, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
