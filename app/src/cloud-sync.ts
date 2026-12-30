import { z } from 'zod';
import { activityDateSchema, activityGoalSchema, introductionSchema, mergeStudyHistory, reviewSchema, reviewSnoozeSchema, seedSchema, sentenceReviewSchema, settingsSchema } from './backup';
import { activityGoalKey, sentenceCompletionKey, sentenceReviewKey } from './activity';
import { listeningPrefix, activatePendingActivityGoal, reconcileStudySession, collectionId, initialCloudState, type CloudOperation, type StudyDatabase } from './db';
import { cardId, defaultSettings, mergeReviewSnoozes, reviewSnoozeKey, mixedReviewId, mixedReviewKey, contextKinds, exerciseFormats, skills, type Settings } from './study';

const keySchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
const text = z.string().max(1000);
const promptSchema = z.object({
  entryId: keySchema, skill: z.enum(['introduce', ...skills]), locale: z.enum(['pt-BR', 'pt-PT']),
  cue: text, supporting: text.optional(), answers: z.array(text).max(100),
  choices: z.array(text).max(100).optional(), audio: text.optional(), format: z.enum(exerciseFormats).optional(), contextKind: z.enum(contextKinds).optional(),
  image: text.optional(), imageChoices: z.array(z.object({ label: text, image: text })).max(4).optional(), reference: text.optional(), packKey: z.string().max(145).optional(),
});
const sessionSchema = z.object({
  id: keySchema, sessionId: z.uuid(), packKey: z.string().max(145),
  type: z.enum(['learn', 'review']), prompts: z.array(promptSchema).min(1).max(100),
  cursor: z.int().nonnegative(), draft: z.string().max(500), hintLevel: z.int().nonnegative().optional(), feedback: reviewSchema.optional(), createdAt: z.iso.datetime(),
}).refine(({ id, type, packKey, prompts }) => (id === mixedReviewId || id.startsWith('review-'))
  ? type === 'review' && packKey === id + '@1.0.0' && prompts.every((prompt) => prompt.skill !== 'introduce' && prompt.packKey && prompt.packKey !== mixedReviewKey)
  : prompts.every((prompt) => !prompt.packKey || prompt.packKey === packKey))
  .refine(({ prompts, cursor, feedback, sessionId }) => cursor < prompts.length && (!feedback ||
  (feedback.sessionId === sessionId && feedback.id.startsWith(`${sessionId}:${cursor}`)
    && feedback.entryId === prompts[cursor].entryId && feedback.skill === prompts[cursor].skill)));

const pageSchema = z.object({
  changes: z.array(z.object({
    sequence: z.int().positive(), kind: z.enum(['review', 'introduction', 'seed', 'setting', 'selection']),
    key: z.string(), value: z.unknown(),
  })).max(200),
  sessions: z.array(z.object({
    collection: keySchema, version: z.uuid(), session: sessionSchema.nullable(),
  }).refine(({ collection, session }) => !session
    || (session.id === collection && collectionId(session.packKey) === collection))),
});

export type Exchange = (cursor: number, pending: CloudOperation[]) => Promise<unknown>;
const batchSize = 100;

export async function syncStudy(database: StudyDatabase, exchange: Exchange, signal?: AbortSignal) {
  const initial = await database.cloudState.get('sync');
  if (initial?.cursor && (!initial.enrollmentBackfilled || !initial.activityGoalsBackfilled)) {
    // Recover events that older application versions may have skipped.
    let cursor = 0;
    const enrolled = new Set(initial.enrolled ?? []);
    const goals: Record<string, number> = {};
    while (cursor < initial.cursor) {
      signal?.throwIfAborted();
      const page = pageSchema.parse(await exchange(cursor, []));
      for (const change of page.changes) {
        if (change.sequence > initial.cursor) break;
        if (change.kind === 'selection') enrolled.add(keySchema.parse(change.value));
        if (change.kind === 'setting' && change.key.startsWith(activityGoalKey)) {
          goals[activityDateSchema.parse(change.key.slice(activityGoalKey.length))] = activityGoalSchema.parse(change.value);
        }
      }
      if (!page.changes.length) break;
      const next = page.changes.at(-1)!.sequence;
      if (next <= cursor) throw new Error('Cloud history is out of order');
      cursor = next;
    }
    await database.transaction('rw', database.cloudState, database.settings, database.outbox, async () => {
      const current = await database.cloudState.get('sync') ?? initialCloudState;
      if (!current.activityGoalsBackfilled && current.cursor === initial.cursor) {
        const settings = (await database.settings.get('settings'))?.value ?? defaultSettings;
        const pending = await database.outbox.toArray();
        const recovered = Object.fromEntries(Object.entries(goals).filter(([date]) => !pending.some(op => op.kind === 'setting' && op.key === activityGoalKey + date)));
        if (Object.keys(recovered).length) await database.settings.put({ key: 'settings', value: { ...settings, activityGoals: { ...settings.activityGoals, ...recovered } } });
      }
      await database.cloudState.put({ ...current, enrollmentBackfilled: true, activityGoalsBackfilled: current.cursor === initial.cursor || current.activityGoalsBackfilled,
        enrolled: [...new Set([...(current.enrolled ?? []), ...enrolled])] });
    });
  }
  for (;;) {
    signal?.throwIfAborted();
    const [state, operations] = await database.transaction('r', database.cloudState, database.outbox, async () => [
      await database.cloudState.get('sync') ?? initialCloudState,
      await database.outbox.limit(batchSize).toArray(),
    ] as const);
    const page = pageSchema.parse(await exchange(state.cursor, operations.map(({ order: _order, ...op }) => op)));
    signal?.throwIfAborted();
    const committed = await database.transaction('rw', [
      database.cloudState, database.outbox, database.settings, database.reviews, database.reviewWords, database.reviewDays, database.historyState, database.introductions,
      database.progress, database.packs, database.sessions,
    ], async () => {
      const current = await database.cloudState.get('sync') ?? { ...initialCloudState };
      // Another tab can have pulled a different page while the request was in flight.
      if (current.cursor !== state.cursor || (!operations.length && JSON.stringify(current.sessionVersions) !== JSON.stringify(state.sessionVersions))
        || !(await Promise.all(operations.map((item) => database.outbox.get(item.order!))))
        .every((item, index) => item?.id === operations[index].id)) return false;
      await database.outbox.bulkDelete(operations.map((item) => item.order!));
      const pending = await database.outbox.toArray();
      const reviews = [];
      const introductions = [];
      const seeds = [];
      const settings = { ...(await database.settings.get('settings'))?.value ?? defaultSettings };
      for (const change of page.changes) {
        const { sequence, kind, key, value } = change;
        if (sequence <= current.cursor) throw new Error('Cloud history is out of order');
        current.cursor = sequence;
        switch (kind) {
          case 'review': {
            const review = reviewSchema.parse(value);
            if (review.id !== key || !key.startsWith(`${review.sessionId}:`)) throw new Error('Invalid cloud review');
            reviews.push(review);
            break;
          }
          case 'introduction': {
            const intro = introductionSchema.parse(value);
            if (intro.entryId !== key) throw new Error('Invalid cloud introduction');
            introductions.push(intro);
            break;
          }
          case 'seed': {
            const seed = seedSchema.parse(value);
            if (cardId(seed.entryId, seed.skill) !== key) throw new Error('Invalid cloud review seed');
            seeds.push(seed);
            break;
          }
          case 'setting':
            if (key.startsWith(listeningPrefix)) {
              const collection=key.slice(listeningPrefix.length);
              const parsed=z.object({sense:keySchema,at:z.iso.datetime()}).safeParse(value);
              if(parsed.success && /^public-[a-z0-9-]{1,72}$/.test(collection)
                && (current.listening?.[collection]?.at ?? '') <= parsed.data.at)
                current.listening={...current.listening,[collection]:parsed.data};
              break;
            }
            if (key.startsWith(reviewSnoozeKey)) {
              const id = key.slice(reviewSnoozeKey.length);
              settings.reviewSnoozes = mergeReviewSnoozes(settings.reviewSnoozes, { [id]: reviewSnoozeSchema.parse(value) });
              break;
            }
            if (pending.some((op) => op.kind === kind && op.key === key)) break;
            if (key.startsWith(activityGoalKey)) {
              const date = activityDateSchema.parse(key.slice(activityGoalKey.length));
              settings.activityGoals = { ...settings.activityGoals, [date]: activityGoalSchema.parse(value) };
            } else if (key.startsWith(sentenceReviewKey)) {
              const id = z.uuid().parse(key.slice(sentenceReviewKey.length));
              const review = sentenceReviewSchema.parse(value);
              settings.sentenceReviews = { ...settings.sentenceReviews, [id]: review };
              settings.sentenceCompletions = { ...settings.sentenceCompletions, [id]: review.at };
            } else if (key.startsWith(sentenceCompletionKey)) {
              const id = z.uuid().parse(key.slice(sentenceCompletionKey.length));
              settings.sentenceCompletions = { ...settings.sentenceCompletions, [id]: z.iso.datetime().parse(value) };
            } else if (key !== 'reviewSnoozes' && key !== 'activityGoals' && key !== 'sentenceCompletions' && key !== 'sentenceReviews' && settingsSchema.keyof().safeParse(key).success) {
              Object.assign(settings, { [key]: value });
            }
            break;
          case 'selection':
            const selected = keySchema.parse(value);
            current.enrolled = [...new Set([...(current.enrolled ?? []), selected])];
            if (!pending.some((op) => op.kind === kind)) current.selection = selected;
            break;
        }
      }
      const updatedSettings = settingsSchema.parse(settings);
      const oldSettings = (await database.settings.get('settings'))?.value;
      if (JSON.stringify(oldSettings) !== JSON.stringify(updatedSettings)) {
        await database.settings.put({ key: 'settings', value: updatedSettings });
      }
      await mergeStudyHistory(database, { reviews, introductions, seeds });

      const versions = new Map(Object.entries(current.sessionVersions ?? {}));
      for (const { collection, version, session } of page.sessions) {
        if (pending.some((op) => op.kind === 'pack-session' && op.key === collection)) continue;
        if (versions.get(collection) === version) {
          if (collection !== mixedReviewId || !session) continue;
          const local = await database.sessions.get(collection);
          // A previous app build may have cached this version without the mixed prompt source keys.
          if (local?.prompts.every((prompt) => Boolean(prompt.packKey))) continue;
        }
        if (!session) {
          await database.sessions.delete(collection);
        } else {
          const keys = [...new Set(session.prompts.map((prompt) => prompt.packKey ?? session.packKey))];
          const packs = await database.packs.bulkGet(keys);
          const entries = new Map(packs.filter((pack) => Boolean(pack)).map((pack) => [pack!.key, new Set(pack!.entries.map((entry) => entry.id))]));
          if (session.prompts.some((prompt) => entries.has(prompt.packKey ?? session.packKey)
            && !entries.get(prompt.packKey ?? session.packKey)!.has(prompt.entryId))) throw new Error('Invalid cloud session entries');
          await database.sessions.put(session);
        }
        versions.set(collection, version);
      }
      if (!pending.some((op) => op.kind === 'session')) {
        const reported = new Set(page.sessions.map(({ collection }) => collection));
        // A pre-upgrade device may still have the legacy session after it ended on another device.
        for (const { id } of await database.sessions.toArray()) {
          if (reported.has(id) || pending.some((op) => op.kind === 'pack-session' && op.key === id)) continue;
          await database.sessions.delete(id);
          versions.delete(id);
        }
      }
      current.sessionVersions = Object.fromEntries(versions);
      current.enrollmentBackfilled = true;
      if (state.cursor === 0) current.activityGoalsBackfilled = true;
      await database.cloudState.put(current);
      for (const session of await database.sessions.toArray()) await reconcileStudySession(database, session);
      return true;
    });
    if (committed && operations.length < batchSize && page.changes.length < 200) {
      if (!await activatePendingActivityGoal(database)) return;
    }
  }
}
