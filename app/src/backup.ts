import {indexNew} from './history-index';
import { z } from 'zod';
import { createEmptyCard } from 'ts-fsrs';
import { sourceDocumentSchema,sourceCardsSchema } from './source-pack';
import { companionSchema } from './listen/model';
import { localeSchema } from './pack';
import { buildGuestSource } from './guest-source';
import { availableCourses,downloadCourse } from './course-library';
import { resolveCourse } from './public-courses';
import { db, installPack, queueCloud, readStudy, updateSettings, type StudyDatabase } from './db';
import { isTuitionMarker, tuitionStages } from './tuition';
import { cardId, contextKinds, schedule, skills, type Review, type Settings } from './study';

const timePeriod = z.string().refine((value) => {
  try {
    Intl.DateTimeFormat('en', { timeZone: value });
    return value.length > 0 && value.length < 100;
  } catch {
    return false;
  }
}, 'Unsupported time zone');

export const activityDateSchema = z.iso.date();
export const activityGoalSchema = z.number().int().min(1).max(1000);

export const sentenceReviewSchema = z.object({
  slowed: z.boolean().optional(),
  sentenceId: z.string().regex(/^[a-f0-9]{64}$/), at: z.iso.datetime(),
  rating: z.union([z.literal(1), z.literal(2), z.literal(3)]), retention: z.number().min(.7).max(.99),
}).strict();

export const reviewSnoozeSchema = z.object({ count: z.number().int().min(0).max(5), at: z.iso.datetime(), until: z.iso.date().optional(), packIds: z.array(z.string()).optional() }).strict();
export const settingsSchema = z.object({
  reviewSnoozes: z.record(z.string(), reviewSnoozeSchema).optional(),
  sentenceReviews: z.record(z.uuid(), sentenceReviewSchema).optional(),
  accent: z.enum(['source','pt-BR','pt-PT','both']).optional(),
  dailyNew: z.number().int().min(0).max(60),
  dailySentences: z.number().int().min(0).max(100).optional(),
  sentenceCompletions: z.record(z.uuid(), z.iso.datetime()).optional(),
  retention: z.number().min(0.7).max(0.99),
  timezone: timePeriod,
  spoilers: z.boolean(),
  activityGoals: z.record(activityDateSchema, activityGoalSchema).optional(),
}).strict();

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
const instant = z.iso.datetime();
const skill = z.enum(skills);
const result = z.enum(['correct', 'near_miss', 'incorrect']);
export const reviewSchema = z.object({
  id: z.string().regex(/^[a-f0-9-]{36}:\d{1,5}(?::[a-f0-9-]{36})?$/),
  entryId: id, skill, at: instant, sessionId: z.uuid(),
  answer: z.string().max(500), result, rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  retention: z.number().min(0.7).max(0.99), assisted: z.boolean().optional(), selfAssessed: z.boolean().optional(), contextKind: z.enum(contextKinds).optional(), tuition: z.enum(tuitionStages).optional(), tuitionPrevious: z.string().max(120).optional(),
}).strict();
export const introductionSchema = z.object({ entryId: id, introducedAt: instant }).strict();
export const seedSchema = z.object({ entryId: id, skill, due: instant }).strict();
const backupSchema = z.object({
  format: z.literal('lusolex-backup'),
  version: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  personal:z.array(z.object({
    id:z.string().regex(/^source-[a-f0-9]{64}$/),title:z.string().trim().min(1).max(200),locale:localeSchema,
    document:sourceDocumentSchema,cards:sourceCardsSchema,companion:companionSchema.optional(),
  }).refine(row=>!row.companion || row.companion.collectionId===row.id)).max(500).optional(),
  exportedAt: instant,
  settings: settingsSchema,
  releases: z.array(z.string().max(145)).max(5000),
  reviews: z.array(reviewSchema).max(500_000),
  introductions: z.array(introductionSchema).max(100_000),
  seeds: z.array(seedSchema).max(400_000),
}).strict();
export type Backup = z.infer<typeof backupSchema>;

export async function makeBackup(database = db,includePersonal=false,snapshot?:Awaited<ReturnType<typeof readStudy>>): Promise<Backup> {
  const { config, introductions, reviews, tuitionEvents, releases, progress } = snapshot ?? await readStudy(database);
  const personal:NonNullable<Backup['personal']>=[];
  if(includePersonal && !database.account){
    for(const pack of releases.filter(p=>p.kind==='source')){
      const map=await database.sourceMaps.get(pack.key);
      if(!map) throw new Error('Missing local source for '+pack.title);
      personal.push({id:pack.id,title:pack.title,locale:pack.locale,document:map.document,cards:map.cards,
        companion:await database.listenCompanions.get(pack.id)});
    }
  }
  return {
    format: 'lusolex-backup', version: personal.length ? 4 : 3, ...(personal.length?{personal}:{}), exportedAt: new Date().toISOString(),
    settings: config, introductions, reviews: [...reviews, ...tuitionEvents.filter(isTuitionMarker)], releases: releases.map((pack) => pack.key),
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
      || ((review.result === 'near_miss' || review.assisted) && review.rating > 2))) throw new Error('Inconsistent backup records');
  return backup;
}

function sameReview(left: Review, right: Review) {
  return left.entryId === right.entryId && left.skill === right.skill && left.sessionId === right.sessionId
    && left.at === right.at && left.answer === right.answer && left.result === right.result
    && left.rating === right.rating && left.retention === right.retention && left.assisted === right.assisted && left.selfAssessed === right.selfAssessed && left.contextKind === right.contextKind && left.tuition === right.tuition && left.tuitionPrevious === right.tuitionPrevious;
}

export async function restoreBackup(input: Backup, restoreSettings: boolean, database: StudyDatabase = db) {
  const backup = previewBackup(input);
  if(database.account && backup.personal?.length) throw new Error('Sign out before restoring a backup containing private device packs.');
  // Resolve imports before opening the transaction. Hashing awaits Web Crypto.
  const personal=await Promise.all((backup.personal??[]).map(async row=>({
    row, pack:await buildGuestSource(row.title,row.locale,row.document,row.cards,row.id),
  })));
  const courses=database.account?[]:await Promise.all(availableCourses()
    .filter(c=>backup.releases.some(key=>key.startsWith(c.id+'@')))
    .map(async item=>{
      const existing=await database.collections.get(item.id);
      if(existing) return;
      return downloadCourse(item).catch(()=>resolveCourse(item.id).catch(()=>undefined));
    }));
  return database.transaction('rw', [database.reviews, database.reviewWords, database.reviewDays, database.historyState, database.introductions, database.progress, database.settings,
    database.sessions, database.outbox,database.packs,database.collections,database.sourceMaps,database.listenCompanions,
    database.assets,database.cloudState], async () => {
    for(const course of courses) if(course) await installPack(course,[],database);
    for(const {row,pack} of personal){
      await installPack(pack,[],database);
      await database.sourceMaps.put({packKey:pack.key,document:row.document,cards:row.cards});
      if(row.companion && !await database.listenCompanions.get(row.id)) await database.listenCompanions.put(row.companion);
    }
    if (await database.sessions.get('active')) throw new Error('Finish or end the current session before restoring');
    const count = await mergeStudyHistory(database, backup, true);
    if (restoreSettings) await updateSettings(backup.settings, database);
    else if (backup.settings.sentenceCompletions || backup.settings.sentenceReviews || backup.settings.reviewSnoozes) {
      const current = (await database.settings.get("settings"))?.value;
      if (current) await updateSettings({ ...current, reviewSnoozes: backup.settings.reviewSnoozes, sentenceReviews: backup.settings.sentenceReviews, sentenceCompletions: backup.settings.sentenceCompletions }, database);
    }
    return count;
  });
}

// Call inside a transaction covering reviews, introductions and progress.
export async function mergeStudyHistory(database: StudyDatabase,
  backup: Pick<Backup, 'reviews' | 'introductions' | 'seeds'>, publish = false) {
  if (!backup.reviews.length && !backup.introductions.length && !backup.seeds.length) return 0;
  const [reviews, introductions, progress] = await Promise.all([
    database.reviews.bulkGet(backup.reviews.map(r=>r.id)), database.introductions.toArray(), database.progress.toArray(),
  ]);
  const seen = new Map(reviews.filter((r):r is Review=>!!r).map((review) => [review.id, review]));
  const recovered = [];
  const affected = new Set<string>();
  for (const review of backup.reviews) {
    const local = seen.get(review.id);
    if (local && sameReview(local, review)) continue;
    if (local) throw new Error('Backup contains a conflicting review ID');
    recovered.push(review);
    seen.set(review.id, review);
    if (!isTuitionMarker(review)) affected.add(cardId(review.entryId, review.skill));
  }
  const tracker = new Map(introductions.map((item) => [item.entryId, item]));
  const earliest = new Map<string, Backup['introductions'][number]>();
  for (const row of backup.introductions) {
    const local = earliest.get(row.entryId) ?? tracker.get(row.entryId);
    if (!local || row.introducedAt < local.introducedAt) earliest.set(row.entryId, row);
  }
  const newIntroductions = [...earliest.values()];
  const changed=[...new Set(recovered.filter(r=>!isTuitionMarker(r)).map(r=>r.entryId))];
  const prior=changed.length ? await database.reviews.where('entryId').anyOf(changed).toArray() : [];
  const combined = [...prior,...recovered].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  const states = new Map(progress.map((state) => [state.id, state]));
  for (const id of affected) states.delete(id);
  for (const review of combined) {
    const id = cardId(review.entryId, review.skill);
    if (!affected.has(id) || isTuitionMarker(review)) continue;
    states.set(id, schedule(review.entryId, review.skill, states.get(id), review.result, review.rating,
      new Date(review.at), review.retention, review.assisted || review.selfAssessed));
  }
  const seedCards = [];
  for (const seed of backup.seeds) {
    const id = cardId(seed.entryId, seed.skill);
    const current = states.get(id);
    if (current && (current.card.reps > 0 || current.card.due <= new Date(seed.due))) continue;
    seedCards.push({
      id, entryId: seed.entryId, skill: seed.skill, algorithm: 'ts-fsrs/5.4.2' as const,
      card: createEmptyCard(new Date(seed.due)), delayedRecall: false,
    });
  }
  await database.reviews.bulkPut(recovered);
  await indexNew(database,recovered);
  await database.introductions.bulkPut(newIntroductions);
  await database.progress.bulkPut([...affected].map((id) => states.get(id)!).concat(seedCards));
  if (publish) {
    for (const review of recovered) await queueCloud(database, 'review', review.id, review);
    for (const intro of newIntroductions) await queueCloud(database, 'introduction', intro.entryId, intro);
    for (const seed of seedCards) await queueCloud(database, 'seed', seed.id,
      { entryId: seed.entryId, skill: seed.skill, due: seed.card.due.toISOString() });
  }
  return recovered.length;
}
