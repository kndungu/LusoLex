import { z } from 'zod';
import { createEmptyCard } from 'ts-fsrs';
import { db, readStudy, type StudyDatabase } from './db';
import { cardId, schedule, skills, type Review, type Settings } from './study';

const timePeriod = z.string().refine((value) => {
  try {
    Intl.DateTimeFormat('en', { timeZone: value });
    return value.length > 0 && value.length < 100;
  } catch {
    return false;
  }
}, 'Unsupported time zone');

export const settingsSchema = z.object({
  dailyNew: z.number().int().min(0).max(60),
  retention: z.number().min(0.7).max(0.99),
  timezone: timePeriod,
  spoilers: z.boolean(),
}).strict();

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
const instant = z.iso.datetime();
const skill = z.enum(skills);
const result = z.enum(['correct', 'near_miss', 'incorrect']);
const review = z.object({
  id: z.string().regex(/^[a-f0-9-]{36}:\d{1,5}$/),
  entryId: id, skill, at: instant, sessionId: z.uuid(),
  answer: z.string().max(500), result, rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  retention: z.number().min(0.7).max(0.99),
}).strict();
const introduction = z.object({ entryId: id, introducedAt: instant }).strict();
const seed = z.object({ entryId: id, skill, due: instant }).strict();
const backupSchema = z.object({
  format: z.literal('lusolex-backup'),
  version: z.literal(1),
  exportedAt: instant,
  settings: settingsSchema,
  releases: z.array(z.string().max(145)).max(5000),
  reviews: z.array(review).max(500_000),
  introductions: z.array(introduction).max(100_000),
  seeds: z.array(seed).max(400_000),
}).strict();
export type Backup = z.infer<typeof backupSchema>;

export async function makeBackup(database = db): Promise<Backup> {
  const { config, introductions, reviews, releases, progress } = await readStudy(database);
  return {
    format: 'lusolex-backup', version: 1, exportedAt: new Date().toISOString(),
    settings: config, introductions, reviews, releases: releases.map((pack) => pack.key),
    seeds: progress.filter(({ card }) => card.reps === 0)
      .map((state) => ({ entryId: state.entryId, skill: state.skill, due: state.card.due.toISOString() })),
  };
}

export function previewBackup(input: unknown): Backup {
  const backup = backupSchema.parse(input);
  if (new Set(backup.reviews.map(({ id }) => id)).size !== backup.reviews.length
    || new Set(backup.introductions.map(({ entryId }) => entryId)).size !== backup.introductions.length
    || new Set(backup.seeds.map(({ entryId, skill }) => cardId(entryId, skill))).size !== backup.seeds.length
    || backup.reviews.some((review) => !review.id.startsWith(`${review.sessionId}:`)
      || (review.result === 'incorrect' && review.rating !== 1)
      || (review.result === 'near_miss' && review.rating > 2))) throw new Error('Inconsistent backup records');
  return backup;
}

function sameReview(left: Review, right: Review) {
  return left.entryId === right.entryId && left.skill === right.skill && left.sessionId === right.sessionId
    && left.at === right.at && left.answer === right.answer && left.result === right.result
    && left.rating === right.rating && left.retention === right.retention;
}

export async function restoreBackup(input: Backup, restoreSettings: boolean, database: StudyDatabase = db) {
  const backup = previewBackup(input);
  return database.transaction('rw', [database.reviews, database.introductions, database.progress, database.settings,
    database.sessions], async () => {
    if (await database.sessions.get('active')) throw new Error('Finish or end the current session before restoring');
    const [reviews, introductions, progress] = await Promise.all([
      database.reviews.toArray(), database.introductions.toArray(), database.progress.toArray(),
    ]);
    const seen = new Map(reviews.map((review) => [review.id, review]));
    const recovered = [];
    const affected = new Set<string>();
    for (const review of backup.reviews) {
      const local = seen.get(review.id);
      if (local && !sameReview(local, review)) throw new Error('Backup contains a conflicting review ID');
      if (local) continue;
      recovered.push(review);
      affected.add(cardId(review.entryId, review.skill));
    }
    const tracker = new Map(introductions.map((item) => [item.entryId, item]));
    const newIntroductions = backup.introductions.filter((row) => {
      const local = tracker.get(row.entryId);
      return !local || row.introducedAt < local.introducedAt;
    });
    const combined = [...reviews, ...recovered].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    const states = new Map(progress.map((state) => [state.id, state]));
    for (const id of affected) states.delete(id);
    for (const review of combined) {
      const id = cardId(review.entryId, review.skill);
      if (!affected.has(id)) continue;
      states.set(id, schedule(review.entryId, review.skill, states.get(id), review.result, review.rating,
        new Date(review.at), review.retention));
    }
    const seedCards = [];
    for (const seed of backup.seeds) {
      const id = cardId(seed.entryId, seed.skill);
      if (states.has(id)) continue;
      seedCards.push({
        id, entryId: seed.entryId, skill: seed.skill, algorithm: 'ts-fsrs/5.4.2' as const,
        card: createEmptyCard(new Date(seed.due)), delayedRecall: false,
      });
    }
    await database.reviews.bulkAdd(recovered);
    await database.introductions.bulkPut(newIntroductions);
    await database.progress.bulkPut([...affected].map((id) => states.get(id)!).concat(seedCards));
    if (restoreSettings) await database.settings.put({ key: 'settings', value: backup.settings as Settings });
    return recovered.length;
  });
}
