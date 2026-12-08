from array import array
from math import sin, tau
from pathlib import Path
import tempfile
import unittest
import wave

from author.voice_preflight import measures, normalize_wav, voice_files, wav_samples


class VoicePreflightTests(unittest.TestCase):
    def test_silence_and_clipping_are_detected(self):
        with self.assertRaisesRegex(ValueError, "silent"):
            measures(22050, array("h", [0] * 5000))
        with self.assertRaisesRegex(ValueError, "clips"):
            measures(22050, array("h", [32767] * 5000))

    def test_normalization_keeps_padding_and_rejects_loudness_clipping(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            original = root / "raw.wav"
            output = root / "final.wav"
            sample_rate = 22050
            with wave.open(str(original), "wb") as stream:
                stream.setparams((1, 2, sample_rate, 0, "NONE", "not compressed"))
                shape = [0] * 8000 + [round(14000 * sin(tau * i / 90)) for i in range(7000)] + [0] * 8000
                stream.writeframes(array("h", shape).tobytes())
            normalize_wav(original, output)
            stats = measures(*wav_samples(output))
            self.assertLess(stats["duration_ms"], 650)
            self.assertGreater(stats["duration_ms"], 440)
            self.assertLess(stats["peak_dbfs"], -1.49)
            self.assertAlmostEqual(stats["rms_dbfs"], -22, delta=0.1)

    def test_locale_mismatch_cannot_fall_back_to_another_voice(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "pt_BR-cadu-medium.onnx.json").write_text('{"language":{"code":"pt_BR"}}')
            with self.assertRaisesRegex(ValueError, "cannot be used for pt-PT"):
                voice_files(root, "pt_BR-cadu-medium", "pt-PT")

    def test_generic_pt_config_requires_the_european_espeak_voice(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            name = "pt_PT-dii-medium"
            config = root / f"{name}.onnx.json"
            config.write_text('{"language":{"code":"pt"},"espeak":{"voice":"pt"}}')
            self.assertEqual(voice_files(root, name, "pt-PT"), (root / f"{name}.onnx", config))
            config.write_text('{"language":{"code":"pt"},"espeak":{"voice":"pt-br"}}')
            with self.assertRaisesRegex(ValueError, "cannot be used for pt-PT"):
                voice_files(root, name, "pt-PT")
