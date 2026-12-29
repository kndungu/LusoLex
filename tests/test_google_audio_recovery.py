import json
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from author.google_audio import replacement_jobs


class RecoveryVoiceTests(unittest.TestCase):
    def test_expanded_voice_pool_only_retries_uncovered_legacy_items(self):
        target = ('sense', 'pt-BR', 'word', 'janela')
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            for name in ('Charon', 'Aoede', 'Kore'):
                voice = 'pt-BR-Chirp3-HD-' + name
                digest = sha256(json.dumps(('janela', voice), ensure_ascii=False).encode()).hexdigest()
                (folder / (digest + '.json')).write_text(json.dumps({
                    'status': 'pending' if name == 'Kore' else 'failed-validation',
                }))
            with patch('author.google_audio.replacement_targets', return_value=({target: ((3, 0), 1, 0)}, set())):
                self.assertEqual(replacement_jobs([], {}, folder, {}, {})[0], {})
                jobs, remaining, _ = replacement_jobs([], {}, folder, {}, {}, recovery_voices=True)
                self.assertEqual(remaining, 1)
                self.assertEqual(len(jobs), 1)
                self.assertEqual(next(iter(jobs))[-1], 'pt-BR-Chirp3-HD-Puck')


    def test_wave_recovery_rate_does_not_repeat_a_failed_or_pending_recipe(self):
        target = ('sense', 'pt-PT', 'word', 'coração')
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            voice = 'pt-PT-Wavenet-E'
            digest = sha256(json.dumps(('coração', voice), ensure_ascii=False).encode()).hexdigest()
            (folder / (digest + '-rate-095.json')).write_text(json.dumps({'status': 'failed-validation'}))
            with patch('author.google_audio.replacement_targets', return_value=({target: ((3, 0), 1, 0)}, set())):
                jobs, _, _ = replacement_jobs([], {}, folder, {}, {}, wave_recovery_rate=0.95)
                self.assertEqual(next(iter(jobs))[-1], 'pt-PT-Wavenet-F')

class RepeatedWordTests(unittest.TestCase):
    def test_requires_exact_repeated_text_and_preserves_distinct_accents(self):
        from author.audio_batch import repeated_word_match
        self.assertTrue(repeated_word_match('que', 'Que, que, que.'))
        self.assertTrue(repeated_word_match('tem que', 'tem que, tem que'))
        self.assertFalse(repeated_word_match('que', 'quê, quê, quê'))
        self.assertFalse(repeated_word_match('que', 'que'))
        self.assertFalse(repeated_word_match('que', 'que, que, quê'))


    def test_ctc_decoder_preserves_accents_and_collapses_frame_repetitions(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("NumPy is installed in the speech validation environment")
        from author.ctc_word_validation import decode_greedy
        logits = np.array([[0, 7, 0], [0, 8, 0], [8, 0, 0], [0, 0, 9]])
        transcript, confidence = decode_greedy(logits, {0: "<pad>", 1: "d", 2: "é"}, 0)
        self.assertEqual(transcript, "dé")
        self.assertGreater(confidence, 0.9)


    def test_ctc_timings_are_measured_from_nonoverlapping_character_frames(self):
        from author.ctc_word_validation import frame_word_timings
        tokens = [["o", .99, 2, 4], ["|", .99, 5, 6], ["d", .99, 7, 9], ["i", .99, 10, 11], ["a", .99, 13, 15]]
        self.assertEqual(frame_word_timings(tokens, .02, .4), [
            {"word": "o", "start": .04, "end": .08},
            {"word": "dia", "start": .14, "end": .3},
        ])
        self.assertEqual(frame_word_timings(tokens, .02, .1), [])


if __name__ == '__main__':
    unittest.main()
