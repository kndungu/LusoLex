import {indexNew,evidence,type WordSummary,type DaySummary,type IndexState,type HistoryIndex} from './history-index';
import Dexie, { type EntityTable } from 'dexie';
import { createEmptyCard, Rating, type Grade } from 'ts-fsrs';
import type { Asset, Pack } from './pack';
import type { ProductionPriority } from './study-buffer';
import { enrichSharedPack } from './shared-cards';
import type { Companion } from './listen/model';
import type { SourceMap } from './source-pack';
import { isTuitionMarker, manualStart, manualRemove, tuitionCases, tuitionPrompt, tuitionTransition, tuitionGuidedPrompt, type TuitionStage } from './tuition';
import { activityGoalKey, activatePendingGoal, sentenceCompletionKey, sentenceReviewKey } from './activity';
import { practice } from './practice';
import {
  cardId, dailyPlan, defaultSettings, isSnoozed, mergeReviewSnoozes, nextReviewSnooze, reviewSnoozeKey, type ReviewSnooze, globalDailyPlan, gradeAnswer, isListeningSkill, isSelfAssessment, isStudyReady, makeLearningPrompts, makeReviewPrompt, refreshContextualPrompt, mixedReviewId, mixedReviewKey, previewRating,
  queueReviews, schedule, type Introduction, type Progress, type Review, type Session, type SentenceReview, type Settings, type Skill,
} from './study';

type Setting = { key: 'settings'; value: Settings };
type Collection = { id: string; packKey: string };
export type CloudOperation = {
  id: string; kind: 'review' | 'introduction' | 'seed' | 'setting' | 'selection' | 'session' | 'pack-session';
  key: string; value: unknown; base?: string | null;
};
export type PendingOperation = CloudOperation & { order?: number };
export type ListeningPosition = { sense:string; at:string };
export const listeningPrefix='course-listen:';
type CloudState = { key: 'sync'; listening?: Record<string,ListeningPosition>; cursor: number; sessionVersions?: Record<string, string>; selection: string | null; enrolled?: string[]; enrollmentBackfilled?: boolean; activityGoalsBackfilled?: boolean; productionPrioritySignature?: string; guestRevision?: string; migrated?: boolean };
export const initialCloudState: CloudState = { key: 'sync', cursor: 0, selection: null };

export class StudyDatabase extends Dexie {
  packs!: EntityTable<Pack, 'key'>;
  collections!: EntityTable<Collection, 'id'>;
  assets!: EntityTable<Asset, 'id'>;
  progress!: EntityTable<Progress, 'id'>;
  historyState!: EntityTable<IndexState,'id'>;
  reviewWords!: EntityTable<WordSummary,'entryId'>;
  reviewDays!: EntityTable<DaySummary,'date'>;
  reviews!: EntityTable<Review, 'id'>;
  introductions!: EntityTable<Introduction, 'entryId'>;
  sessions!: EntityTable<Session, 'id'>;
  settings!: EntityTable<Setting, 'key'>;
  outbox!: EntityTable<PendingOperation, 'order'>;
  cloudState!: EntityTable<CloudState, 'key'>;
  lexiconPacks!: EntityTable<Pack, 'key'>;
  listenAudio!: Dexie.Table<{hash:string;file:Blob} | {hash:string;bytes:ArrayBuffer;mime:string},string>;
  listenCompanions!: EntityTable<Companion & { pending?: boolean }, 'collectionId'>;
  sourceMaps!: EntityTable<SourceMap & { packKey: string }, 'packKey'>;

  constructor(name = 'lusolex', readonly account?: string) {
    super(name);
    this.version(1).stores({
      packs: 'key, id',
      collections: 'id',
      assets: 'id',
      progress: 'id, entryId',
      reviews: 'id, entryId, at',
      introductions: 'entryId, introducedAt',
      sessions: 'id',
      settings: 'key',
    });
    this.version(2).stores({ outbox: '++order', cloudState: 'key' });
    this.version(3).stores({ lexiconPacks: 'key', sourceMaps: 'packKey' });
    this.version(7).stores({reviews:'id, entryId, at, [at+id]',progress:'id, entryId, card.due',
      reviewWords:'entryId',reviewDays:'date',historyState:'id'});
    this.version(6).stores({listenAudio:'hash'});
    this.version(5).stores({ listenCompanions: 'collectionId' });
    this.version(4).stores({ sessions: 'id, &sessionId' }).upgrade(async (transaction) => {
      const sessions = transaction.table<Session, string>('sessions');
      const legacy = await sessions.get('active');
      if (legacy) {
        await sessions.delete('active');
        const id = collectionId(legacy.packKey);
        await sessions.put({ ...legacy, id });
        const states = transaction.table<CloudState & { sessionVersion?: string | null }, string>('cloudState');
        const state = await states.get('sync');
        if (state?.sessionVersion) {
          const { sessionVersion, ...rest } = state;
          await states.put({ ...rest, sessionVersions: { [id]: sessionVersion } });
        }
      }
    });
  }
}

export const db = new StudyDatabase();
export const collectionId = (packKey: string) => packKey.split('@', 1)[0];

export async function queueCloud(database: StudyDatabase, kind: CloudOperation['kind'], key: string, value: unknown) {
  if (!database.account) return;
  const id = crypto.randomUUID();
  if (kind === 'pack-session') {
    const state = await database.cloudState.get('sync') ?? initialCloudState;
    const versions = state.sessionVersions ?? {};
    const base = Object.hasOwn(versions, key) ? versions[key] : null;
    await database.outbox.add({ id, kind, key, value, base });
    await database.cloudState.put({ ...state, sessionVersions: { ...state.sessionVersions, [key]: id } });
  } else {
    await database.outbox.add({ id, kind, key, value });
  }
}

export async function publishProductionPriority(database: StudyDatabase, report: ProductionPriority) {
  if (!database.account) return;
  await database.transaction('rw', database.cloudState, database.outbox, async () => {
    const state = await database.cloudState.get('sync') ?? initialCloudState;
    const signature = JSON.stringify(report);
    if (signature === state.productionPrioritySignature) return;
    await queueCloud(database, 'setting', 'production-priority', report);
    await database.cloudState.put({ ...state, productionPrioritySignature: signature });
  });
}

export async function reconcileDownloadedSessions(database: StudyDatabase) {
  await database.transaction('rw', [database.sessions, database.packs, database.reviews, database.reviewWords, database.reviewDays, database.historyState, database.progress, database.settings, database.cloudState, database.outbox], async () => {
    for (const session of await database.sessions.toArray()) await reconcileStudySession(database, session);
  });
}

export async function selectCloudCollection(database: StudyDatabase, selection: string) {
  await database.transaction('rw', database.cloudState, database.outbox, async () => {
    const state = await database.cloudState.get('sync') ?? initialCloudState;
    if (state.selection === selection) return;
    await database.cloudState.put({ ...state, selection, enrolled: [...new Set([...(state.enrolled ?? []), selection])] });
    await queueCloud(database, 'selection', 'collection', selection);
  });
}

export async function initialize(database = db) {
  await database.transaction('rw', [
    database.packs, database.collections, database.settings, database.sessions, database.reviews, database.reviewWords, database.reviewDays, database.historyState, database.progress,
    database.outbox, database.cloudState,
  ], async () => {
    if (!(await database.packs.get(practice.key))) await database.packs.add(practice);
    if (!(await database.collections.get(practice.id))) await database.collections.add({ id: practice.id, packKey: practice.key });
    const stored = await database.settings.get('settings');
    if (!stored) await database.settings.add({ key: 'settings', value: defaultSettings });
    else if (!database.account) await activatePendingActivityGoal(database);
    for (const pack of await database.packs.toArray()) {
      const enriched = enrichSharedPack(pack);
      if (enriched !== pack) await database.packs.put(enriched);
    }
    for (const session of await database.sessions.toArray()) await reconcileStudySession(database, session);
  });
}

export async function reconcileStudySession(database: StudyDatabase, session: Session, now = new Date()) {
  const pending = session.prompts.slice(session.cursor);
  const keys = [...new Set(pending.map(prompt => prompt.packKey ?? session.packKey))];
  const packs = await database.packs.bulkGet(keys);
  const byKey = new Map(packs.filter((pack): pack is Pack => Boolean(pack)).map(pack => [pack.key, pack]));
  // Wait for the cloud installer to supply missing releases. Do not lose their saved prompts.
  if (keys.some(key => !byKey.has(key))) return;
  const settings = (await database.settings.get("settings"))?.value ?? defaultSettings;
  const ready = pending.filter(prompt => {
    if (session.type === "review" && !(prompt === pending[0] && session.feedback) && isSnoozed(settings, prompt.entryId, now)) return false;
    const pack = byKey.get(prompt.packKey ?? session.packKey)!;
    const entry = pack.entries.find(entry => entry.id === prompt.entryId);
    return entry && isStudyReady(entry, pack);
  });
  const refreshed = ready.map(prompt => {
    if (prompt === pending[0] && session.feedback) return prompt;
    const pack = byKey.get(prompt.packKey ?? session.packKey)!;
    const entry = pack.entries.find(entry => entry.id === prompt.entryId)!;
    return refreshContextualPrompt(prompt, entry, pack);
  });
  if (pending.length === ready.length && ready.every((prompt, index) => prompt === refreshed[index])) return;
  const keepCurrent = pending[0] === ready[0];
  const currentUnchanged = keepCurrent && ready[0] === refreshed[0];
  // A graded answer retains its original prompt index, including when its card is deferred.
  const graded = !keepCurrent ? session.feedback : undefined;
  if (graded) await recordReview(database, pending[0]?.choices ? { ...graded, assisted: true } : graded);
  if (!ready.length) {
    await database.sessions.delete(session.id);
    await queueCloud(database, 'pack-session', session.id, null);
    return;
  }
  const cursor = session.cursor + (graded ? 1 : 0);
  const updated = {
    ...session, cursor,
    prompts: [...session.prompts.slice(0, cursor), ...refreshed],
    feedback: keepCurrent ? session.feedback : undefined,
    draft: currentUnchanged ? session.draft : '',
    hintLevel: currentUnchanged ? session.hintLevel : undefined,
  };
  await database.sessions.put(updated);
  await queueCloud(database, 'pack-session', session.id, updated);
}

// A draft keystroke changes sessions, not the immutable history. Reuse projections
// until a committed event or a rebuilt index changes the history marker.
const viewCache=new WeakMap<StudyDatabase,{token:string;history:HistoryIndex;rows:Review[]}>();
export async function readStudy(database = db, compact=false) {
  return database.transaction('r', [
    database.packs, database.collections, database.settings, database.progress,
    database.introductions, database.sessions, database.reviews, database.reviewWords, database.reviewDays, database.historyState, database.cloudState,
  ], async () => {
    const state=compact?await database.historyState.get('history'):undefined;
    const config=await database.settings.get('settings');
    let history:HistoryIndex|undefined;
    let rows:Review[]|undefined;
    if(state?.ready && state.zone===(config?.value??defaultSettings).timezone && state.total===await database.reviews.count()){
      const token=state.generation+':'+state.total;
      const cached=viewCache.get(database);
      if(cached?.token===token){
        history=cached.history;rows=cached.rows;
      }else{
        const [words,days]=await Promise.all([database.reviewWords.toArray(),database.reviewDays.toArray()]);
        history={words,days};rows=evidence(words);
        viewCache.set(database,{token,history,rows});
      }
    }
    const [active, releases, progress, introductions, sessions, reviews, cloudState] = await Promise.all([
      database.collections.toArray(), database.packs.toArray(),
      database.progress.toArray(), database.introductions.toArray(), database.sessions.toArray(),
      rows??database.reviews.toArray(), database.cloudState.get('sync'),
    ]);
    const activeKeys = new Set(active.map((record) => record.packKey));
    return {
      packs: releases.filter((pack) => activeKeys.has(pack.key)),
      ...(history?{history}:{}), releases, config: config?.value ?? defaultSettings, progress, introductions, sessions, reviews: reviews.filter(review => !isTuitionMarker(review)), tuitionEvents: reviews.filter(review => Boolean(review.tuition)), cloudState,
    };
  });
}
export type StudySnapshot = Omit<Awaited<ReturnType<typeof readStudy>>, 'tuitionEvents'> & { tuitionEvents?: Review[] };

export async function updateSettings(value: Settings, database = db) {
  await database.transaction('rw', database.settings, database.outbox, async () => {
    const previous = (await database.settings.get('settings'))?.value ?? defaultSettings;
    const goals = { ...previous.activityGoals, ...value.activityGoals };
    const sentenceReviews = { ...value.sentenceReviews, ...previous.sentenceReviews };
    const sentenceCompletions = { ...value.sentenceCompletions, ...previous.sentenceCompletions };
    const reviewSnoozes = mergeReviewSnoozes(previous.reviewSnoozes, value.reviewSnoozes);
    const updated = { ...value, ...(Object.keys(reviewSnoozes).length ? { reviewSnoozes } : {}), ...(Object.keys(goals).length ? { activityGoals: goals } : {}),
      ...(Object.keys(sentenceReviews).length ? { sentenceReviews } : {}),
      ...(Object.keys(sentenceCompletions).length ? { sentenceCompletions } : {}) };
    await database.settings.put({ key: 'settings', value: updated });
    for (const key of Object.keys(updated) as (keyof Settings)[]) {
      if (key !== 'reviewSnoozes' && key !== 'activityGoals' && key !== 'sentenceCompletions' && key !== 'sentenceReviews' && updated[key] !== previous[key]) await queueCloud(database, 'setting', key, updated[key]);
    }
    for (const [id, snooze] of Object.entries(reviewSnoozes)) {
      if (snooze !== previous.reviewSnoozes?.[id]) await queueCloud(database, "setting", reviewSnoozeKey + id, snooze);
    }
    for (const [id, review] of Object.entries(sentenceReviews)) {
      if (!previous.sentenceReviews?.[id]) await queueCloud(database, 'setting', sentenceReviewKey + id, review);
    }
    for (const [id, at] of Object.entries(sentenceCompletions)) {
      if (!previous.sentenceCompletions?.[id]) await queueCloud(database, "setting", sentenceCompletionKey + id, at);
    }
    for (const [date, goal] of Object.entries(goals)) {
      if (goal !== previous.activityGoals?.[date]) await queueCloud(database, 'setting', activityGoalKey + date, goal);
    }
  });
}

// Each solved exercise is an immutable event, so offline devices can merge without losing counts.
export async function recordSentenceCompletion(id: string, database = db, now = new Date(), result?: Pick<SentenceReview, 'sentenceId' | 'rating'>) {
  await database.transaction('rw', database.settings, database.outbox, async () => {
    const current = (await database.settings.get('settings'))?.value ?? defaultSettings;
    if (current.sentenceCompletions?.[id]) return;
    const at = now.toISOString();
    const updated = { ...current, sentenceCompletions: { ...current.sentenceCompletions, [id]: at } };
    if (result) {
      const review = { ...result, at, retention: current.retention };
      updated.sentenceReviews = { ...current.sentenceReviews, [id]: review };
      await queueCloud(database, 'setting', sentenceReviewKey + id, review);
    }
    await database.settings.put({key:'settings', value:updated});
    await queueCloud(database, 'setting', sentenceCompletionKey + id, at);
  });
}

export async function activatePendingActivityGoal(database = db, now = new Date()) {
  return database.transaction('rw', database.settings, database.outbox, async () => {
    const settings = (await database.settings.get('settings'))?.value ?? defaultSettings;
    const updated = activatePendingGoal(settings, now);
    if (updated === settings) return false;
    await updateSettings(updated, database);
    return true;
  });
}

export function compareVersions(first: string, second: string) {
  const values = second.split('.').map(Number);
  const difference = first.split('.').map((part, index) => Number(part) - values[index]);
  return difference.find((item) => item !== 0) ?? 0;
}

export async function installPack(pack: Pack, assets: Asset[], database = db) {
  return database.transaction('rw', [database.packs, database.assets, database.collections, database.settings, database.outbox, database.cloudState], async () => {
    for (const asset of assets) {
      const current = await database.assets.get(asset.id);
      if (current && current.mime !== asset.mime) throw new Error('An existing checksum has conflicting media types');
    }
    const stored = await database.packs.get(pack.key);
    if (stored) {
      if (stored.manifestHash !== pack.manifestHash) throw new Error('That pack version already has different contents');
      return false;
    }
    const installed = await database.packs.toArray();
    const locales = new Map(installed.flatMap((release) => release.entries.map((entry) => [entry.id, entry.locale] as const)));
    if (pack.entries.some((entry) => locales.has(entry.id) && locales.get(entry.id) !== entry.locale)) {
      throw new Error('A stable entry ID refers to a different locale');
    }
    if (assets.length) await database.assets.bulkPut(assets);
    await database.packs.add(enrichSharedPack(pack));
    const active = await database.collections.get(pack.id);
    const current = active && await database.packs.get(active.packKey);
    if (!active && pack.kind !== "practice") {
      const settings = (await database.settings.get("settings"))?.value ?? defaultSettings;
      for (const entry of pack.entries) {
        const item = settings.reviewSnoozes?.[entry.id];
        if (item?.count && item.packIds && !item.packIds.includes(pack.id)) await writeReviewSnooze(database, entry.id, { count: 0, at: new Date().toISOString() });
      }
    }
    const stage = { practice: 0, draft: 1, pilot: 2, preview: 3, complete: 4, course: 4, source: 4 };
    if (!current || stage[pack.kind] > stage[current.kind]
      || (stage[pack.kind] === stage[current.kind] && compareVersions(pack.version, current.version) > 0)) {
      await database.collections.put({ id: pack.id, packKey: pack.key });
    }
    return true;
  });
}

export async function activatePack(key: string, database = db) {
  await database.transaction('rw', database.packs, database.collections, async () => {
    const pack = await database.packs.get(key);
    if (!pack) throw new Error('This release is unavailable');
    await database.collections.put({ id: pack.id, packKey: pack.key });
  });
}

export async function startSession(packKey: string, intent: 'learn' | 'review', practiceAudio: boolean, now = new Date(), database = db, focused = false) {
  return database.transaction('rw', [
    database.packs, database.collections, database.settings, database.introductions, database.progress, database.sessions,
    database.outbox, database.cloudState, database.reviews, database.reviewWords, database.reviewDays, database.historyState,
  ], async () => {
    const pack = await database.packs.get(packKey);
    if (!pack) throw new Error('This collection is unavailable');
    const existing = await database.sessions.get(pack.id);
    if (existing) {
      await reconcileStudySession(database, existing, now);
      const saved = await database.sessions.get(pack.id);
      if (saved?.type === intent) return true;
      if (saved?.type === 'review' && intent === 'learn') {
        // Preserve the original attempt and cursor in an independent review slot.
        const id = 'review-' + saved.sessionId;
        const moved = { ...saved, id, packKey: id + '@1.0.0',
          prompts: saved.prompts.map(prompt => ({ ...prompt, packKey: prompt.packKey ?? saved.packKey })) };
        await database.sessions.delete(saved.id);
        await queueCloud(database, 'pack-session', saved.id, null);
        await database.sessions.put(moved);
        await queueCloud(database, 'pack-session', id, moved);
      } else if (saved) return false;
    }
    const settings = (await database.settings.get('settings'))?.value ?? defaultSettings;
    const introductions = await database.introductions.toArray();
    const progress = await database.progress.toArray();
    const plan = dailyPlan(pack, introductions, progress, settings, now, practiceAudio);
    const type = intent;
    const newWords = focused && type === 'learn'
      ? globalDailyPlan(await activePacks(database), pack, introductions, progress, settings, now, practiceAudio).next : plan.next;
    const prompts = type === 'review'
      ? queueReviews(plan.due, 5).map((item) => makeReviewPrompt(item, pack))
      : makeLearningPrompts(newWords.slice(0, 3), pack, pack.kind === 'practice' && practiceAudio);
    if (!prompts.length) return false;
    const session: Session = {
      id: pack.id, sessionId: crypto.randomUUID(), packKey, type,
      prompts, cursor: 0, draft: '', createdAt: now.toISOString(),
    };
    await database.sessions.put(session);
    await queueCloud(database, 'pack-session', session.id, session);
    return true;
  });
}

async function activePacks(database: StudyDatabase) {
  const keys = (await database.collections.toArray()).map(({ packKey }) => packKey);
  return (await database.packs.bulkGet(keys)).filter((pack): pack is Pack => Boolean(pack));
}

export async function startMixedReview(focusId: string | undefined, practiceAudio: boolean, now = new Date(), database = db, selectedSkills?: readonly Skill[]) {
  return database.transaction('rw', [database.packs, database.collections, database.settings, database.introductions,
    database.progress, database.sessions, database.outbox, database.cloudState, database.reviews, database.reviewWords, database.reviewDays, database.historyState], async () => {
    for (const session of await database.sessions.toArray()) await reconcileStudySession(database, session, now);
    const sessions = await database.sessions.toArray();
    const saved = sessions.find(({ id }) => id === mixedReviewId)
      ?? sessions.filter(({ type }) => type === 'review').sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (saved) return saved.id;
    const packs = await activePacks(database);
    const settings = (await database.settings.get('settings'))?.value ?? defaultSettings;
    const plan = globalDailyPlan(packs, packs.find(({ id }) => id === focusId), await database.introductions.toArray(),
      await database.progress.toArray(), settings, now, practiceAudio);
    const eligible = plan.due.filter(item => !selectedSkills || selectedSkills.includes(item.skill));
    const prompts = queueReviews(eligible, 5).map((item) => ({ ...makeReviewPrompt(item, item.pack), packKey: item.pack.key }));
    if (!prompts.length) return undefined;
    const session: Session = { id: mixedReviewId, sessionId: crypto.randomUUID(), packKey: mixedReviewKey, type: 'review',
      prompts, cursor: 0, draft: '', createdAt: now.toISOString() };
    await database.sessions.put(session);
    await queueCloud(database, 'pack-session', session.id, session);
    return session.id;
  });
}

export async function saveDraft(sessionId: string, index: number, draft: string, database = db) {
  await database.transaction('rw', database.sessions, async () => {
    const session = await database.sessions.where('sessionId').equals(sessionId).first();
    if (session?.sessionId === sessionId && session.cursor === index && !session.feedback) {
      await database.sessions.put({ ...session, draft });
    }
  });
}

export async function useCardHint(sessionId: string, index: number, database: StudyDatabase) {
  await database.transaction('rw', database.sessions, database.outbox, database.cloudState, async () => {
    const session = await database.sessions.where('sessionId').equals(sessionId).first();
    if (!session || session.cursor !== index || session.feedback) return;
    const updated = { ...session, hintLevel: (session.hintLevel ?? 0) + 1 };
    await database.sessions.put(updated);
    await queueCloud(database, 'pack-session', session.id, updated);
  });
}

export async function submitAnswer(sessionId: string, index: number, answer: string, now = new Date(), database = db, reveal = false, selfRating?: Grade) {
  return database.transaction('rw', [database.sessions, database.settings, database.outbox, database.cloudState], async () => {
    const session = await database.sessions.where('sessionId').equals(sessionId).first();
    if (!session || session.sessionId !== sessionId || session.cursor !== index || session.feedback) return false;
    const prompt = session.prompts[index];
    const self = isSelfAssessment(prompt.skill);
    if (prompt.skill === 'introduce' || (!self && !reveal && !answer.trim()) || answer.length > 500
      || self !== (selfRating !== undefined) || (selfRating !== undefined && ![1, 2, 3, 4].includes(selfRating))) return false;
    const result = self ? selfRating === Rating.Again ? 'incorrect' : 'correct' : reveal ? 'incorrect' : gradeAnswer(answer, prompt.answers);
    const config = (await database.settings.get('settings'))?.value ?? defaultSettings;
    const assisted = Boolean(prompt.choices || session.hintLevel);
    const feedback: Review = {
      id: `${session.sessionId}:${index}${database.account ? `:${crypto.randomUUID()}` : ''}`,
      entryId: prompt.entryId, skill: prompt.skill,
      at: now.toISOString(), sessionId: session.sessionId, answer, result, rating: assisted && result === 'correct' ? Rating.Hard : selfRating ?? previewRating(result),
      retention: config.retention, ...(prompt.contextKind ? { contextKind: prompt.contextKind } : {}), assisted, ...(self ? { selfAssessed: true } : {}),
    };
    const updated = { ...session, feedback, draft: answer };
    await database.sessions.put(updated);
    await queueCloud(database, 'pack-session', session.id, updated);
    return true;
  });
}

export async function advanceSession(
  sessionId: string, index: number, options: { rating?: Grade; skipListening?: boolean; deferExercise?: boolean; practiceAudio?: boolean },
  now = new Date(), database = db,
) {
  return database.transaction('rw', [
    database.sessions, database.packs, database.progress, database.reviews, database.reviewWords, database.reviewDays, database.historyState, database.introductions,
    database.outbox, database.cloudState, database.settings,
  ], async () => {
    const session = await database.sessions.where('sessionId').equals(sessionId).first();
    if (!session || session.sessionId !== sessionId || session.cursor !== index) return false;
    const prompt = session.prompts[index];
    const skipListening = options.skipListening && isListeningSkill(prompt.skill);
    if (prompt.skill !== 'introduce' && !session.feedback && !skipListening && !(options.deferExercise && (isSelfAssessment(prompt.skill) || (prompt.format === 'picture' || prompt.format === 'picture-recognition')))) return false;
    if (session.feedback) await recordReview(database, prompt.choices ? { ...session.feedback, assisted: true } : session.feedback, options.rating);
    const next = index + 1;
    if (session.type === 'learn' && (prompt.skill === 'introduce' || session.prompts[next]?.entryId !== prompt.entryId)
      && !(await database.introductions.get(prompt.entryId))) {
      const pack = await database.packs.get(session.packKey);
      const entry = pack?.entries.find((item) => item.id === prompt.entryId);
      if (!entry || !pack) throw new Error('The active entry is unavailable');
      const id = cardId(entry.id, 'meaning');
      if (!(await database.progress.get(id))) {
        await database.progress.add({ id, entryId: entry.id, skill: 'meaning', algorithm: 'ts-fsrs/5.4.2',
          card: createEmptyCard(now), delayedRecall: false });
        await queueCloud(database, 'seed', id, { entryId: entry.id, skill: 'meaning', due: now.toISOString() });
      }
      const introduction = { entryId: entry.id, introducedAt: now.toISOString() };
      await database.introductions.add(introduction);
      await queueCloud(database, 'introduction', entry.id, introduction);
    }
    if (next === session.prompts.length) {
      await database.sessions.delete(session.id);
      await queueCloud(database, 'pack-session', session.id, null);
      return 'finished';
    }
    const updated = { ...session, cursor: next, draft: '', feedback: undefined, hintLevel: undefined };
    await database.sessions.put(updated);
    await queueCloud(database, 'pack-session', session.id, updated);
    return 'advanced';
  });
}

async function writeReviewSnooze(database: StudyDatabase, entryId: string, item: ReviewSnooze) {
  const settings = (await database.settings.get('settings'))?.value ?? defaultSettings;
  if ((settings.reviewSnoozes?.[entryId]?.at ?? '') > item.at) return;
  await database.settings.put({ key: 'settings', value: { ...settings, reviewSnoozes: { ...settings.reviewSnoozes, [entryId]: item } } });
  await queueCloud(database, 'setting', reviewSnoozeKey + entryId, item);
}

export async function restoreReviewWord(entryId: string, database = db, now = new Date()) {
  await database.transaction('rw', database.settings, database.outbox, async () => {
    await writeReviewSnooze(database, entryId, { count: 0, at: now.toISOString() });
  });
}

export async function skipReview(sessionId: string, index: number, now = new Date(), database = db) {
  return database.transaction('rw', [database.sessions, database.settings, database.collections, database.outbox, database.cloudState, database.packs, database.reviews, database.reviewWords, database.reviewDays, database.historyState, database.progress], async () => {
    const session = await database.sessions.where('sessionId').equals(sessionId).first();
    if (!session || session.type !== 'review' || session.cursor !== index || (session.feedback && session.feedback.result !== 'incorrect')) return false;
    if (session.feedback) await recordReview(database, session.feedback);
    const prompt = session.prompts[index];
    const settings = (await database.settings.get('settings'))?.value ?? defaultSettings;
    const enrolled = (await database.cloudState.get("sync"))?.enrolled ?? [];
    const packIds = [...new Set([...(await database.collections.toArray()).map(pack => pack.id), ...enrolled])];
    const item = nextReviewSnooze(settings, prompt.entryId, now, packIds);
    await writeReviewSnooze(database, prompt.entryId, item);
    if (item.until) {
      for (const other of await database.sessions.toArray()) {
        if (other.id !== session.id && other.type === "review") await reconcileStudySession(database, other, now);
      }
    }
    const remaining = session.prompts.slice(index + 1);
    const others = remaining.filter(card => card.entryId !== prompt.entryId);
    const deferred = item.until ? [] : [prompt, ...remaining.filter(card => card.entryId === prompt.entryId)];
    const prompts = [...session.prompts.slice(0, index + 1), ...others, ...deferred];
    if (prompts.length === index + 1) {
      await database.sessions.delete(session.id);
      await queueCloud(database, 'pack-session', session.id, null);
      return 'finished';
    }
    const updated = { ...session, prompts, cursor: index + 1, draft: '', hintLevel: undefined, feedback: undefined };
    await database.sessions.put(updated);
    await queueCloud(database, 'pack-session', session.id, updated);
    return 'advanced';
  });
}

async function recordReview(database: StudyDatabase, review: Review, desired = review.rating) {
  if (await database.reviews.get(review.id)) return;
  const rating = review.result === 'incorrect' ? Rating.Again
    : (review.result === 'near_miss' || review.assisted) ? Math.min(Rating.Hard, desired) as Grade : desired;
  const old = await database.progress.get(cardId(review.entryId, review.skill));
  await database.reviews.add({ ...review, rating });
  await indexNew(database,[{...review,rating}]);
  await queueCloud(database, 'review', review.id, { ...review, rating });
  if (!isTuitionMarker(review) && review.result === 'correct' && !review.assisted && !review.selfAssessed) {
    const settings = (await database.settings.get('settings'))?.value ?? defaultSettings;
    if (settings.reviewSnoozes?.[review.entryId]?.count) await writeReviewSnooze(database, review.entryId, { count: 0, at: review.at });
  }
  if (!isTuitionMarker(review)) await database.progress.put(schedule(review.entryId, review.skill, old, review.result, rating,
    new Date(review.at), review.retention, review.assisted || review.selfAssessed));
}

export async function endSession(sessionId: string, database = db) {
  await database.transaction('rw', [
    database.sessions, database.outbox, database.cloudState, database.reviews, database.reviewWords, database.reviewDays, database.historyState, database.progress, database.settings,
  ], async () => {
    const session = await database.sessions.where('sessionId').equals(sessionId).first();
    if (session?.sessionId === sessionId) {
      if (session.feedback) await recordReview(database, session.prompts[session.cursor]?.choices ? { ...session.feedback, assisted: true } : session.feedback);
      await database.sessions.delete(session.id);
      await queueCloud(database, 'pack-session', session.id, null);
    }
  });
}

// Every tuition transition is an immutable synchronized event. Guided steps never modify FSRS.
export async function recordTuition(key: string, previous: string, stage: TuitionStage, answer: string, practiceAudio: boolean, database = db, now = new Date()) {
  return database.transaction('rw', [database.reviews, database.reviewWords, database.reviewDays, database.historyState, database.progress, database.packs, database.collections,
    database.settings, database.introductions, database.sessions, database.outbox, database.cloudState], async () => {
    const snapshot = await readStudy(database,true);
    const item = tuitionCases(snapshot, now, practiceAudio).find(candidate => candidate.key === key);
    if (!item || item.previous !== previous) return false;
    const expected = tuitionTransition(item.stage);
    if (stage !== 'flag' && stage !== expected) return false;
    if (['guided-choice', 'guided', 'interlude'].includes(stage) && gradeAnswer(answer, tuitionGuidedPrompt(item).answers) !== 'correct') return false;
    const marker = ['diagnose', 'explain', 'guided-choice', 'guided', 'interlude', 'flag'].includes(stage);
    const prompt = tuitionPrompt(item);
    const result = marker ? 'correct' : gradeAnswer(answer, prompt.answers);
    const sessionId = crypto.randomUUID();
    await recordReview(database, { id: sessionId + ':0', sessionId, entryId: item.entry.id, skill: marker ? item.skill : prompt.skill as Skill,
      at: now.toISOString(), answer: marker ? '' : answer.slice(0, 500), result, rating: marker ? Rating.Hard : previewRating(result),
      retention: snapshot.config.retention, assisted: marker, contextKind: prompt.contextKind, tuition: stage, tuitionPrevious: previous });
    return true;
  });
}

export async function startTuition(entryId: string, skill: Skill, database = db, now = new Date(), remove = false) {
  if (isSelfAssessment(skill)) skill = 'meaning';
  await database.transaction('rw', [database.reviews, database.reviewWords, database.reviewDays, database.historyState, database.progress, database.settings, database.outbox, database.cloudState], async () => {
    const config = (await database.settings.get('settings'))?.value ?? defaultSettings;
    const sessionId = crypto.randomUUID();
    await recordReview(database, { id: sessionId + ':0', sessionId, entryId, skill, at: now.toISOString(), answer: remove ? manualRemove : manualStart,
      result: 'correct', rating: Rating.Hard, retention: config.retention, assisted: true, tuition: 'start' });
  });
}


// Save one stable sense per collection. A later edition may reorder the examples.
export async function saveListeningPosition(database: StudyDatabase, collection:string, sense:string, now=new Date()){
  if(!database.account || !/^public-[a-z0-9-]{1,72}$/.test(collection)) return;
  await database.transaction('rw',database.cloudState,database.outbox,async()=>{
    const state=await database.cloudState.get('sync') ?? initialCloudState;
    const position={sense,at:now.toISOString()};
    if(state.listening?.[collection]?.sense===sense)return;
    await database.cloudState.put({...state,listening:{...state.listening,[collection]:position}});
    await queueCloud(database,'setting',listeningPrefix+collection,position);
  });
}
