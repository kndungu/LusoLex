import unittest

from author.voice_intelligibility import word_errors, words


class VoiceIntelligibilityTests(unittest.TestCase):
    def test_normalization_preserves_accents_and_word_boundaries(self):
        self.assertEqual(words("Vam’bora, NÃO!"), ["vambora", "não"])
        self.assertNotEqual(words("pôr"), words("por"))
        self.assertNotEqual(words("vambora"), words("vamos embora"))

    def test_word_error_distance(self):
        self.assertEqual(word_errors(words("Eu trouxe um livro"), words("Trouxe dois livros hoje")), 4)
        self.assertEqual(word_errors(words("Vam'bora."), words("Vambora!")), 0)
