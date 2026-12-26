import { expect, it } from 'vitest';
import { sentenceWords, scrambledIndices, firstMismatch } from './sentence-practice';
it('preserves Portuguese accents and grades repeated tokens by text', () => {
  const words = sentenceWords('Vou à rua e à loja.');
  expect(words).toEqual(['vou','à','rua','e','à','loja']);
  expect(firstMismatch(words, [0,4,2,3,1,5])).toBe(-1);
  expect(firstMismatch(words,[0,2,1])).toBe(1);
  expect(scrambledIndices(words,42)).toEqual(scrambledIndices(words,42));
  expect(new Set(scrambledIndices(words,42)).size).toBe(words.length);
  expect(sentenceWords('Diz-me, então.')).toEqual([]);
});
