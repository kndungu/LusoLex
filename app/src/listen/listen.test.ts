import { describe, expect, it } from 'vitest';
import { activeCue, lyricImport, parseVideoId, trackSchema } from './model';
const videoId = 'abcdefghijk';
describe('Listen', () => {
  it('validates provider URLs and keeps tracking parameters out', () => {
    expect(parseVideoId('https://youtu.be/abcdefghijk?t=42')).toBe(videoId);
    expect(parseVideoId('https://www.youtube.com/watch?v=abcdefghijk&list=PL_x')).toBe(videoId);
    expect(() => parseVideoId('https://youtube.com.evil.example/watch?v=abcdefghijk')).toThrow();
    expect(() => parseVideoId('https://evil.example/abcdefghijk')).toThrow();
  });
  it('preserves repeated lines with distinct timings and handles offset', () => {
    const track = trackSchema.parse({
      videoId,
      ...lyricImport('[offset:250]\n[00:04.00][00:12.00]A rua acorda\n[00:08.00]O dia começa'),
    });
    expect(track.lines).toEqual(['A rua acorda', 'O dia começa', 'A rua acorda']);
    expect(activeCue(track, 3700, 18000)).toBeUndefined();
    expect(activeCue(track, 3750, 18000)?.line).toBe(0);
    expect(activeCue(track, 11750, 18000)?.line).toBe(2);
  });
  it('handles gaps, backward seek and partial timing', () => {
    const track = trackSchema.parse({
      videoId,
      lines: ['A', 'B', 'C'],
      cues: [
        { line: 0, startMs: 1000, endMs: 2000 },
        { line: 2, startMs: 4000 },
      ],
      offsetMs: 0,
    });
    expect(activeCue(track, 2000, 6000)).toBeUndefined();
    expect(activeCue(track, 4100, 6000)?.line).toBe(2);
    expect(activeCue(track, 1500, 6000)?.line).toBe(0);
    expect(activeCue(track, 6000, 6000)).toBeUndefined();
  });
  it('rejects duplicate timestamps and unknown lines', () => {
    expect(
      trackSchema.safeParse({ videoId, lines: ['a'], cues: [{ line: 1, startMs: 0 }], offsetMs: 0 }).success,
    ).toBe(false);
    expect(
      trackSchema.safeParse({
        videoId,
        lines: ['a', 'b'],
        cues: [
          { line: 0, startMs: 2 },
          { line: 1, startMs: 2 },
        ],
        offsetMs: 0,
      }).success,
    ).toBe(false);
  });
});

import { editLyrics, termIndex, lineMatches } from './model';
import { sample } from './demo';
it('keeps marks and offset for corrections and requires consent for structural edits', () => {
  const original = { ...sample, videoId, offsetMs: 250 };
  const fixed = editLyrics(original, original.lines.join('\n').replace('azul', 'verde'));
  expect(fixed.cues).toEqual(original.cues);
  expect(fixed.offsetMs).toBe(250);
  expect(() => editLyrics(original, 'Uma linha')).toThrow('line count');
  expect(editLyrics(original, 'Uma linha', true).cues).toEqual([]);
  expect(() => editLyrics(original, '', true)).toThrow('at least one');
  expect(editLyrics(original, '[00:02]Uma linha').cues).toEqual([{ line: 0, startMs: 2000 }]);
});
it('matches repeated words while leaving ambiguous forms and word fragments alone', () => {
  const index = termIndex([
    { id: '1', lemma: 'rua', forms: ['ruas', 'via'] },
    { id: '2', lemma: 'ver', forms: ['via'] },
  ]);
  expect(lineMatches('Rua, via, ruas, arruar!', index)).toEqual([
    { id: '1', start: 0, end: 3 },
    { id: '1', start: 10, end: 14 },
  ]);
});
