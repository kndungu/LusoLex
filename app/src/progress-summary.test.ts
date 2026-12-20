import { expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import type { StudySnapshot } from './db';
import type { Entry, Pack } from './pack';
import { practice } from './practice';
import { summarizeProgress } from './progress-summary';
import { defaultSettings, schedule, type Review } from './study';

it('counts shared senses and due skills once and keeps incomplete pack entries visible', () => {
  const startedAt = new Date('2026-03-26T23:10:00Z');
  const now = new Date('2026-03-30T00:15:00Z');
  const shared: Entry = { ...practice.entries[0],
    pronunciation: { ipa: 'ʒaˈnɛlɐ', convention: 'phonemic', evidence: 'Test fixture', status: 'verified' },
    media: { word_audio: 'word.mp3', example_audio: 'example.mp3', no_image_reason: 'Text example' },
  };
  const draft: Entry = { ...practice.entries[1], id: 'draft-fixture', pos: 'Unreviewed' };
  const installed: Pack = { ...practice, entries: [shared, practice.entries[2]] };
  const song: Pack = { ...practice, id: 'song', key: 'song@1.0.0', kind: 'source', entries: [shared, draft] };
  const learned = schedule(shared.id, 'meaning',
    schedule(shared.id, 'meaning', undefined, 'correct', Rating.Easy, startedAt, .9),
    'correct', Rating.Good, now, .9);
  const review = (id: string, at: string, result: Review['result']): Review =>
    ({ id, at, result, entryId: shared.id, skill: 'meaning', sessionId: 'fixture', answer: '', retention: .9, rating: Rating.Good });
  const snapshot: StudySnapshot = {
    packs: [installed, song], releases: [installed, song], config: { ...defaultSettings, timezone: 'Europe/Lisbon' },
    progress: [learned], introductions: [{ entryId: shared.id, introducedAt: startedAt.toISOString() }],
    reviews: [review('old', '2026-03-22T23:59:00Z', 'correct'), review('yesterday', '2026-03-28T23:45:00Z', 'incorrect'),
      review('today', '2026-03-29T23:45:00Z', 'correct')],
    cloudState: undefined, sessions: [],
  };
  const summary = summarizeProgress(snapshot, now, false);
  expect(summary.started).toBe(1);
  expect([...summary.startedIds]).toEqual([shared.id]);
  expect(summary.recall).toEqual(new Set([shared.id]));
  expect(summary.due).toBe(1); // One additional skill activates for a shared entry at a time.
  expect(summary.packs).toMatchObject([
    { recalled: 1, ready: 1, preparing: 0, due: 1 },
    { recalled: 1, ready: 0, preparing: 1, due: 1 },
  ]);
  expect(summary.packs[0].words.ready).toEqual([practice.entries[2]]);
  expect(summary.packs[1].words.preparing).toEqual([draft]);
  expect(summary.packs[0].plan.next).toEqual(summary.packs[0].words.ready);
  expect(summary.days.map(({ date, answers }) => [date, answers])).toEqual([
    ['2026-03-24', 0], ['2026-03-25', 0], ['2026-03-26', 0], ['2026-03-27', 0], ['2026-03-28', 1], ['2026-03-29', 0], ['2026-03-30', 1],
  ]);
  expect(summary.accuracy).toEqual([{ skill: 'meaning', answers: 2, correct: 1 }]);
});

it('separates retained reading from self-assessed pronunciation and counts documented delayed recall', () => {
  const startedAt = new Date('2026-03-01T10:00:00Z');
  const delayedAt = new Date('2026-03-09T10:00:00Z');
  const entry = { ...practice.entries[0], media: { word_audio: 'word' } };
  const pack = { ...practice, entries: [entry] };
  const progress = schedule(entry.id, 'meaning', schedule(entry.id, 'meaning', undefined, 'correct', Rating.Easy, startedAt, .9),
    'correct', Rating.Good, delayedAt, .9);
  const review = (id: string, at: Date): Review => ({ id, entryId: entry.id, skill: 'meaning', at: at.toISOString(),
    sessionId: 'fixture', answer: entry.gloss, result: 'correct', rating: Rating.Good, retention: .9, assisted: false });
  const self: Review = { ...review('speech', delayedAt), skill: 'pronunciation', selfAssessed: true };
  const snapshot: StudySnapshot = { packs: [pack], releases: [pack], config: defaultSettings,
    progress: [progress], introductions: [{ entryId: entry.id, introducedAt: startedAt.toISOString() }],
    reviews: [review('first', startedAt), review('later', delayedAt), self], cloudState: undefined, sessions: [] };
  const summary = summarizeProgress(snapshot, delayedAt, false);
  expect(summary.dimensions.find(({ id }) => id === 'reading')?.known.size).toBe(1);
  expect(summary.dimensions.find(({ id }) => id === 'listening')?.known.size).toBe(0);
  expect(summary.dimensions.find(({ id }) => id === 'pronunciation')?.known.size).toBe(1);
  expect(summary.delayed).toEqual([{ interval: 7, total: 1, correct: 1 }, { interval: 30, total: 0, correct: 0 }]);
  expect(summary.accuracy.map(({ skill }) => skill)).not.toContain('pronunciation');
});

it('counts established senses once and reports only the first recorded independent new-context attempt', () => {
  const startedAt = new Date('2026-03-01T10:00:00Z');
  const current = new Date('2026-03-09T10:00:00Z');
  const entry = practice.entries[0];
  const pack = { ...practice, entries: [entry] };
  const tracks = ['meaning', 'context', 'production-native'] as const;
  const progress = tracks.map((skill) => schedule(entry.id, skill,
    schedule(entry.id, skill, undefined, 'correct', Rating.Easy, startedAt, .9), 'correct', Rating.Good, current, .9));
  const review = (id: string, result: Review['result']): Review => ({
    id, entryId: entry.id, skill: 'context', at: current.toISOString(), sessionId: 'fixture', answer: '', result,
    rating: result === 'correct' ? Rating.Good : Rating.Again, retention: .9, assisted: false, contextKind: 'additional',
  });
  const snapshot: StudySnapshot = { packs: [pack], releases: [pack], config: defaultSettings,
    progress, introductions: [{ entryId: entry.id, introducedAt: startedAt.toISOString() }],
    reviews: [review('first', 'incorrect'), review('second', 'correct')], cloudState: undefined, sessions: [] };
  const summary = summarizeProgress(snapshot, current, false);
  expect([...summary.established]).toEqual([entry.id]);
  expect(summary.transfer).toEqual({ total: 1, correct: 0 });
});
