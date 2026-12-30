import { dailyTotals } from './progress-model';
import { vocabularyProgress } from './progress-summary';
import 'fake-indexeddb/auto';
import { afterEach, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { previewBackup, makeBackup, restoreBackup } from './backup';
import { syncStudy, type Exchange } from './cloud-sync';
import { advanceSession, endSession, initialize, installPack, readStudy, recordSentenceCompletion, saveDraft, selectCloudCollection, startMixedReview, startSession, StudyDatabase, submitAnswer, updateSettings, type CloudOperation } from './db';
import { practice } from './practice';
import { defaultSettings, globalDailyPlan, mixedReviewId } from './study';

const databases: StudyDatabase[] = [];
const now = new Date('2026-12-10T10:00:00Z');
afterEach(async () => { await Promise.all(databases.splice(0).map((db) => db.delete())); });

async function device() {
  const database = new StudyDatabase(crypto.randomUUID(), 'test-account');
  databases.push(database);
  await initialize(database);
  return database;
}

function server() {
  const changes: (CloudOperation & { sequence: number })[] = [];
  const sessions = new Map<string, { collection: string; version: string; session: unknown }>();
  const exchange: Exchange = async (after, pending) => {
    for (const op of structuredClone(pending)) {
      if (op.kind === 'pack-session') {
        if (op.base === (sessions.get(op.key)?.version ?? null)) {
          sessions.set(op.key, { collection: op.key, version: op.id, session: op.value });
        }
      } else if (!changes.some((item) => item.id === op.id || (item.kind === 'review' && item.key === op.key))) {
        changes.push({ ...op, sequence: changes.length + 1 });
      }
    }
    return JSON.parse(JSON.stringify({ changes: changes.slice(after, after + 200), sessions: [...sessions.values()] }));
  };
  return exchange;
}

it('resumes at the graded prompt on a second device and retries accepted history exactly once', async () => {
  const [laptop, tablet] = await Promise.all([device(), device()]);
  const exchange = server();
  await updateSettings({ ...defaultSettings, dailyNew: 1 }, laptop);
  await selectCloudCollection(laptop, practice.id);
  await startSession(practice.key, 'learn', false, now, laptop);
  const started = (await readStudy(laptop)).sessions[0]!;
  await advanceSession(started.sessionId, 0, {}, now, laptop);
  await submitAnswer(started.sessionId, 1, started.prompts[1].answers[0], now, laptop);
  await syncStudy(laptop, exchange);
  await syncStudy(tablet, exchange);
  const handoff = await readStudy(tablet);
  expect(handoff.config.dailyNew).toBe(1);
  expect(handoff.cloudState?.selection).toBe(practice.id);
  expect(handoff.sessions[0]?.cursor).toBe(1);
  expect(handoff.sessions[0]?.feedback?.result).toBe('correct');
  await advanceSession(started.sessionId, 1, { rating: Rating.Good }, now, tablet);
  await expect(syncStudy(tablet, async (cursor, pending) => {
    await exchange(cursor, pending);
    throw new Error('connection lost after server commit');
  })).rejects.toThrow('connection lost');
  expect(await tablet.outbox.count()).toBeGreaterThan(0);
  await syncStudy(tablet, exchange);
  await syncStudy(laptop, exchange);
  expect(await tablet.outbox.count()).toBe(0);
  expect((await readStudy(laptop)).sessions[0]?.cursor).toBe(2);
  expect((await readStudy(laptop)).reviews).toHaveLength(1);
  expect(previewBackup(await makeBackup(laptop)).reviews).toHaveLength(1);
});

it('keeps independently completed answers from two offline devices and converges on one session', async () => {
  const [a, b] = await Promise.all([device(), device()]);
  const exchange = server();
  await updateSettings({ ...defaultSettings, dailyNew: 1 }, a);
  await startSession(practice.key, 'learn', false, now, a);
  const started = (await readStudy(a)).sessions[0]!;
  await advanceSession(started.sessionId, 0, {}, now, a);
  await syncStudy(a, exchange);
  await syncStudy(b, exchange);
  for (const [i, database] of [a, b].entries()) {
    const at = new Date(now.getTime() + i * 30_000);
    expect(await submitAnswer(started.sessionId, 1, i ? 'wrong' : started.prompts[1].answers[0], at, database)).toBe(true);
    expect(await advanceSession(started.sessionId, 1, {}, at, database)).toBe('advanced');
  }
  await syncStudy(b, exchange);
  await syncStudy(a, exchange);
  await syncStudy(b, exchange);
  const [first, second] = await Promise.all([readStudy(a), readStudy(b)]);
  expect(first.reviews).toHaveLength(2);
  expect(first.reviews).toEqual(second.reviews);
  expect(first.progress).toEqual(second.progress);
  expect(first.sessions).toEqual(second.sessions);
  expect(first.introductions[0].introducedAt).toBe(now.toISOString());
  for (const snapshot of [first, second]) {
    expect(dailyTotals(snapshot, now)).toMatchObject({learned:1, target:1, count:2});
    expect(vocabularyProgress(snapshot, now, false).startedIds.size).toBe(1);
  }
});

it('switches collections without replacing a paused lesson or clearing it when another lesson ends', async () => {
  const [laptop, tablet] = await Promise.all([device(), device()]);
  const exchange = server();
  const secondPack = { ...practice, id: 'second-pack', key: 'second-pack@1.0.0', title: 'Second pack' };
  await installPack(secondPack, [], laptop);
  await installPack(secondPack, [], tablet);
  await startSession(practice.key, 'learn', false, now, laptop);
  const original = (await readStudy(laptop)).sessions[0]!;
  await advanceSession(original.sessionId, 0, {}, now, laptop);
  await saveDraft(original.sessionId, 1, 'win', laptop);

  await selectCloudCollection(laptop, secondPack.id);
  await startSession(secondPack.key, 'learn', false, now, laptop);
  const local = await readStudy(laptop);
  expect(local.sessions.find(({ id }) => id === practice.id)).toMatchObject({ cursor: 1, draft: 'win' });
  await syncStudy(laptop, exchange);
  await syncStudy(tablet, exchange);

  const remote = await readStudy(tablet);
  expect(remote.cloudState?.selection).toBe(secondPack.id);
  expect(remote.sessions.find(({ id }) => id === practice.id)?.sessionId).toBe(original.sessionId);
  const other = remote.sessions.find(({ id }) => id === secondPack.id)!;
  await endSession(other.sessionId, tablet);
  await syncStudy(tablet, exchange);
  await syncStudy(laptop, exchange);
  expect((await readStudy(laptop)).sessions).toMatchObject([{ id: practice.id, cursor: 1, draft: 'win' }]);
});

it('deduplicates mixed reviews, resumes with the originating packs, and retains the weekly focus on both devices', async () => {
  const [laptop, tablet] = await Promise.all([device(), device()]);
  const exchange = server();
  const unique = { ...practice.entries[1], id: 'song-unique' };
  const song = { ...practice, id: 'weekly-song', key: 'weekly-song@1.0.0', title: 'Weekly song', entries: [practice.entries[0], unique, practice.entries[2]] };
  await installPack(song, [], laptop);
  await installPack(song, [], tablet);
  await selectCloudCollection(laptop, practice.id);
  await selectCloudCollection(laptop, song.id);
  for (const entry of [practice.entries[0], practice.entries[3], unique]) {
    await laptop.introductions.add({ entryId: entry.id, introducedAt: new Date(now.getTime() - 86_400_000).toISOString() });
  }
  const snapshot = await readStudy(laptop);
  const plan = globalDailyPlan(snapshot.packs, song, snapshot.introductions, snapshot.progress, snapshot.config, now, false);
  expect(new Set(plan.due.map(({ entry, skill }) => `${entry.id}:${skill}`)).size).toBe(plan.due.length);
  expect(plan.next.map(({ id }) => id)).toEqual([practice.entries[2].id]);
  await startMixedReview(song.id, false, now, laptop);
  const session = await laptop.sessions.get(mixedReviewId);
  expect(new Set(session?.prompts.map(({ packKey }) => packKey))).toEqual(new Set([song.key, practice.key]));
  await submitAnswer(session!.sessionId, 0, session!.prompts[0].answers[0], now, laptop);
  await syncStudy(laptop, exchange);
  await syncStudy(tablet, exchange);
  const handoff = await tablet.sessions.get(mixedReviewId);
  expect(handoff).toEqual(session && { ...session, draft: session.prompts[0].answers[0], feedback: handoff?.feedback });
  expect(handoff?.feedback?.result).toBe('correct');
  expect((await tablet.cloudState.get('sync'))?.selection).toBe(song.id);
  expect((await tablet.cloudState.get('sync'))?.enrolled).toEqual([practice.id, song.id]);
  await tablet.sessions.put({ ...handoff!, prompts: handoff!.prompts.map(({ packKey: _key, ...prompt }) => prompt) });
  await syncStudy(tablet, exchange);
  expect((await tablet.sessions.get(mixedReviewId))?.prompts).toEqual(handoff?.prompts);
  await advanceSession(handoff!.sessionId, 0, {}, now, tablet);
  await syncStudy(tablet, exchange);
  await syncStudy(laptop, exchange);
  expect((await laptop.sessions.get(mixedReviewId))?.cursor).toBe(1);
  expect((await laptop.cloudState.get('sync'))?.selection).toBe(song.id);
  expect(await startSession(song.key, 'learn', false, now, laptop, true)).toBe(true);
  expect((await laptop.sessions.get(song.id))?.type).toBe('learn');
});

it('recovers historic selections for a device that previously synced only the most recent focus', async () => {
  const laptop = await device();
  const exchange = server();
  await selectCloudCollection(laptop, 'old-song');
  await selectCloudCollection(laptop, 'new-song');
  await syncStudy(laptop, exchange);
  const state = (await laptop.cloudState.get('sync'))!;
  await laptop.cloudState.put({ ...state, enrolled: undefined, enrollmentBackfilled: undefined });
  await syncStudy(laptop, exchange);
  expect((await laptop.cloudState.get('sync'))?.enrolled).toEqual(['old-song', 'new-song']);
  expect((await laptop.cloudState.get('sync'))?.selection).toBe('new-song');
});

it('syncs and replays the separate auditory comprehension track with the original sense ID', async () => {
  const [laptop, tablet] = await Promise.all([device(), device()]);
  const exchange = server();
  const entry = { ...practice.entries[0], media: { word_audio: 'fixture-audio' } };
  const pack = { ...practice, id: 'listening-fixture', key: 'listening-fixture@1.0.0', entries: [entry] };
  await installPack(pack, [], laptop);
  await installPack(pack, [], tablet);
  await startSession(pack.key, 'learn', false, now, laptop);
  const started = (await readStudy(laptop)).sessions[0]!;
  expect(started.prompts[2].skill).toBe('listening-meaning');
  await advanceSession(started.sessionId, 0, {}, now, laptop);
  await submitAnswer(started.sessionId, 1, entry.gloss, now, laptop);
  await advanceSession(started.sessionId, 1, {}, now, laptop);
  await submitAnswer(started.sessionId, 2, entry.gloss, now, laptop);
  await advanceSession(started.sessionId, 2, {}, now, laptop);
  await syncStudy(laptop, exchange);
  await syncStudy(tablet, exchange);
  const restored = await readStudy(tablet);
  expect(restored.reviews.map(({ skill }) => skill)).toEqual(expect.arrayContaining(['meaning', 'listening-meaning']));
  expect(restored.progress.map(({ id }) => id)).toEqual(expect.arrayContaining([
    entry.id + ':meaning', entry.id + ':listening-meaning',
  ]));
  expect(previewBackup(await makeBackup(tablet)).version).toBe(3);
});

it('resumes advanced self-assessment on a second device without claiming objectively retained recall', async () => {
  const [laptop, tablet] = await Promise.all([device(), device()]);
  const exchange = server();
  const entry = practice.entries[0];
  const introducedAt = new Date(now.getTime() - 30 * 86400000).toISOString();
  const backup = await makeBackup(laptop);
  await restoreBackup({ ...backup, introductions: [{ entryId: entry.id, introducedAt }],
    seeds: [{ entryId: entry.id, skill: 'sentence-production', due: introducedAt }] }, false, laptop);
  expect(await startMixedReview(practice.id, false, now, laptop, ['sentence-production'])).toBe(mixedReviewId);
  const started = (await readStudy(laptop)).sessions[0]!;
  expect(started.prompts[0].skill).toBe('sentence-production');
  await submitAnswer(started.sessionId, 0, 'A minha janela é grande.', now, laptop, false, Rating.Good);
  await syncStudy(laptop, exchange);
  await syncStudy(tablet, exchange);
  const session = (await readStudy(tablet)).sessions[0]!;
  expect(session.prompts[0].reference).toBe(entry.example?.translation);
  expect(session.feedback?.selfAssessed).toBe(true);
  await advanceSession(started.sessionId, 0, {}, now, tablet);
  await syncStudy(tablet, exchange);
  await syncStudy(laptop, exchange);
  expect((await readStudy(laptop)).reviews[0]).toMatchObject({ skill: 'sentence-production', selfAssessed: true });
  expect((await readStudy(laptop)).progress[0].delayedRecall).toBe(false);
});

it('syncs independent date-effective answer goals across offline devices and retains earlier goals', async () => {
  const [a, b] = await Promise.all([device(), device()]);
  const exchange = server();
  await updateSettings({ ...defaultSettings, activityGoals: { '2026-03-10': 40 } }, a);
  await updateSettings({ ...defaultSettings, activityGoals: { '2026-03-12': 50 } }, b);
  await syncStudy(a, exchange);
  await syncStudy(b, exchange);
  await syncStudy(a, exchange);
  const goals = { '2026-03-10': 40, '2026-03-12': 50 };
  expect((await readStudy(a)).config.activityGoals).toEqual(goals);
  expect((await readStudy(b)).config.activityGoals).toEqual(goals);
  expect(previewBackup(await makeBackup(b)).settings.activityGoals).toEqual(goals);
});

it('recovers answer goals that an older app skipped before upgrading', async () => {
  const [a, b] = await Promise.all([device(), device()]);
  const exchange = server();
  await updateSettings({ ...defaultSettings, activityGoals: { '2026-03-10': 40 } }, a);
  await syncStudy(a, exchange);
  await syncStudy(b, exchange);
  const state = (await b.cloudState.get('sync'))!;
  await b.cloudState.put({ ...state, activityGoalsBackfilled: undefined });
  await b.settings.put({ key: 'settings', value: defaultSettings });
  await syncStudy(b, exchange);
  expect((await readStudy(b)).config.activityGoals).toEqual({ '2026-03-10': 40 });
});

it('activates a legacy scheduled goal on a new device and syncs the effective date', async () => {
  const [a, b] = await Promise.all([device(), device()]);
  const exchange = server();
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
  await updateSettings({ ...defaultSettings, timezone: 'UTC', activityGoals: { [tomorrow]: 100 } }, a);
  await syncStudy(a, exchange);
  await syncStudy(b, exchange);
  expect((await readStudy(b)).config.activityGoals?.[today]).toBe(100);
  expect((await readStudy(b)).config.activityGoals?.[tomorrow]).toBe(100);
  expect(await a.outbox.count()).toBe(0);
});

it('syncs private production priorities without changing learner settings', async () => {
  const { publishProductionPriority } = await import('./db');
  const [a,b] = await Promise.all([device(),device()]);
  const report = { schemaVersion: 1 as const, date: '2026-12-23', dailyNew: 10, ready: 12, focusReady: 12, focusShortfall:18, target: 30, shortfall: 18, repairCount: 1,
    candidates: [{ id:'demo-janela', locale:'pt-BR' as const, priority:'review' as const, needs:['word-audio' as const] }] };
  const exchange=server();
  await publishProductionPriority(a,report); await publishProductionPriority(a,report);
  expect(await a.outbox.count()).toBe(1);
  await syncStudy(a,exchange); await syncStudy(b,exchange);
  expect((await readStudy(b)).config).toEqual(defaultSettings);
  expect(await a.outbox.count()).toBe(0);
});

it('preserves a paused legacy review when starting new words in the same pack and syncs both slots', async () => {
  const [laptop, tablet] = await Promise.all([device(), device()]);
  const exchange = server();
  await laptop.introductions.add({ entryId: practice.entries[0].id, introducedAt: '2026-12-09T10:00:00Z' });
  await startSession(practice.key, 'review', false, now, laptop);
  const review = (await readStudy(laptop)).sessions[0]!;
  await saveDraft(review.sessionId, 0, 'unfinished', laptop);
  await syncStudy(laptop, exchange);
  expect(await startSession(practice.key, 'learn', false, now, laptop)).toBe(true);
  await syncStudy(laptop, exchange);
  await syncStudy(tablet, exchange);
  const saved = (await readStudy(tablet)).sessions;
  expect(saved).toHaveLength(2);
  expect(saved.find(item => item.type === 'review')).toMatchObject({ sessionId: review.sessionId, draft: 'unfinished' });
  expect(saved.find(item => item.type === 'learn')?.id).toBe(practice.id);
});

it('merges sentence progress and the configurable target across offline devices without double counting', async () => {
  const [a,b] = await Promise.all([device(),device()]);
  const exchange = server();
  await updateSettings({...defaultSettings,timezone:'UTC',dailySentences:4},a);
  await syncStudy(a,exchange);
  await syncStudy(b,exchange);
  const first = crypto.randomUUID(), second = crypto.randomUUID();
  await recordSentenceCompletion(first,a,now,{sentenceId:'a'.repeat(64),rating:Rating.Good});
  await recordSentenceCompletion(first,a,now,{sentenceId:'a'.repeat(64),rating:Rating.Good});
  await recordSentenceCompletion(second,b,now,{sentenceId:'b'.repeat(64),rating:Rating.Hard});
  await syncStudy(a,exchange);
  await syncStudy(b,exchange);
  await syncStudy(a,exchange);
  for (const database of [a,b]) {
    const snapshot = await readStudy(database);
    expect(Object.keys(snapshot.config.sentenceReviews ?? {})).toHaveLength(2);
    expect(snapshot.reviews).toHaveLength(0);
    expect(snapshot.progress).toHaveLength(0);
    expect(dailyTotals(snapshot,now)).toMatchObject({sentences:2,sentenceGoal:4});
    expect(dailyTotals(await readStudy(database),new Date(now.getTime()+86400000)).sentences).toBe(0);
  }
  const backup = await makeBackup(a);
  const restored = await device();
  await restoreBackup(backup,false,restored);
  expect((await readStudy(restored)).config.sentenceReviews).toEqual(backup.settings.sentenceReviews);
  expect(Object.keys((await readStudy(restored)).config.sentenceCompletions ?? {})).toHaveLength(2);
});

it('synchronizes a skipped word and its manual restoration between devices', async () => {
  const { skipReview, restoreReviewWord } = await import('./db');
  const [laptop, tablet] = await Promise.all([device(), device()]);
  const exchange = server();
  await startSession(practice.key, 'learn', false, now, laptop);
  const started = (await readStudy(laptop)).sessions[0]!;
  await advanceSession(started.sessionId, 0, {}, now, laptop);
  await endSession(started.sessionId, laptop);
  await startSession(practice.key, 'review', false, now, laptop);
  const review = (await readStudy(laptop)).sessions[0]!;
  const word = review.prompts[0].entryId;
  await skipReview(review.sessionId, 0, now, laptop);
  await syncStudy(laptop, exchange);
  await syncStudy(tablet, exchange);
  const first = await readStudy(tablet);
  expect(first.config.reviewSnoozes?.[word]?.count).toBe(1);
  expect(first.reviews).toHaveLength(0);
  await restoreReviewWord(word, tablet, new Date(now.getTime() + 1000));
  await syncStudy(tablet, exchange);
  await syncStudy(laptop, exchange);
  expect((await readStudy(laptop)).config.reviewSnoozes?.[word]?.count).toBe(0);
  expect(previewBackup(await makeBackup(laptop)).settings.reviewSnoozes?.[word]?.count).toBe(0);
});

it('resumes public Listen by sense and keeps the later position after a stale offline upload',async()=>{
  const {saveListeningPosition}=await import('./db');
  const [a,b]=await Promise.all([device(),device()]);
  const exchange=server();
  await saveListeningPosition(a,'public-mundo','word-six',new Date('2026-12-10T10:05:00Z'));
  await saveListeningPosition(b,'public-mundo','word-two',now);
  await syncStudy(a,exchange);
  await syncStudy(b,exchange);
  await syncStudy(a,exchange);
  for(const client of [a,b])expect((await client.cloudState.get('sync'))?.listening?.['public-mundo'].sense).toBe('word-six');
  await saveListeningPosition(b,'public-mundo','word-one',new Date('2026-12-10T10:06:00Z'));
  await syncStudy(b,exchange);
  await syncStudy(a,exchange);
  expect((await a.cloudState.get('sync'))?.listening?.['public-mundo'].sense).toBe('word-one');
  await saveListeningPosition(a,'private-song','hidden');
  expect(await a.outbox.count()).toBe(0);
});
