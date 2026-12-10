import { z } from 'zod';
import { introductionSchema, mergeStudyHistory, reviewSchema, seedSchema, settingsSchema } from './backup';
import { initialCloudState, type CloudOperation, type StudyDatabase } from './db';
import { cardId, defaultSettings, skills, type Settings } from './study';

const keySchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
const text = z.string().max(1000);
const promptSchema = z.object({
  entryId: keySchema, skill: z.enum(['introduce', ...skills]), locale: z.enum(['pt-BR', 'pt-PT']),
  cue: text, supporting: text.optional(), answers: z.array(text).max(100),
  choices: z.array(text).max(100).optional(), audio: text.optional(),
});
const sessionSchema = z.object({
  id: z.literal('active'), sessionId: z.uuid(), packKey: z.string().max(145),
  type: z.enum(['learn', 'review']), prompts: z.array(promptSchema).min(1).max(100),
  cursor: z.int().nonnegative(), draft: z.string().max(500), feedback: reviewSchema.optional(), createdAt: z.iso.datetime(),
}).refine(({ prompts, cursor, feedback, sessionId }) => cursor < prompts.length && (!feedback ||
  (feedback.sessionId === sessionId && feedback.id.startsWith(`${sessionId}:${cursor}`)
    && feedback.entryId === prompts[cursor].entryId && feedback.skill === prompts[cursor].skill)));

const pageSchema = z.object({
  changes: z.array(z.object({
    sequence: z.int().positive(), kind: z.enum(['review', 'introduction', 'seed', 'setting', 'selection']),
    key: z.string(), value: z.unknown(),
  })).max(200),
  sessionVersion: z.uuid().nullable(),
  session: sessionSchema.nullable(),
});

export type Exchange = (cursor: number, pending: CloudOperation[]) => Promise<unknown>;
const batchSize = 100;

export async function syncStudy(database: StudyDatabase, exchange: Exchange, signal?: AbortSignal) {
  for (;;) {
    signal?.throwIfAborted();
    const [state, operations] = await database.transaction('r', database.cloudState, database.outbox, async () => [
      await database.cloudState.get('sync') ?? initialCloudState,
      await database.outbox.limit(batchSize).toArray(),
    ] as const);
    const page = pageSchema.parse(await exchange(state.cursor, operations.map(({ order: _order, ...op }) => op)));
    signal?.throwIfAborted();
    const committed = await database.transaction('rw', [
      database.cloudState, database.outbox, database.settings, database.reviews, database.introductions,
      database.progress, database.packs, database.sessions,
    ], async () => {
      const current = await database.cloudState.get('sync') ?? { ...initialCloudState };
      // Another tab can have pulled a different page while the request was in flight.
      if (current.cursor !== state.cursor || (!operations.length && current.sessionVersion !== state.sessionVersion)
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
            if (settingsSchema.keyof().safeParse(key).success && !pending.some((op) => op.kind === kind && op.key === key)) {
              Object.assign(settings, { [key]: value });
            }
            break;
          case 'selection':
            if (!pending.some((op) => op.kind === kind)) current.selection = keySchema.parse(value);
            break;
        }
      }
      const updatedSettings = settingsSchema.parse(settings);
      const oldSettings = (await database.settings.get('settings'))?.value;
      if (JSON.stringify(oldSettings) !== JSON.stringify(updatedSettings)) {
        await database.settings.put({ key: 'settings', value: updatedSettings });
      }
      await mergeStudyHistory(database, { reviews, introductions, seeds });

      if (!pending.some((op) => op.kind === 'session') && current.sessionVersion !== page.sessionVersion) {
        if (!page.session) {
          await database.sessions.delete('active');
          current.sessionVersion = page.sessionVersion;
        } else {
          const pack = await database.packs.get(page.session.packKey);
          if (pack) {
            const entries = new Set(pack.entries.map((entry) => entry.id));
            if (!page.session.prompts.every((prompt) => entries.has(prompt.entryId))) throw new Error('Invalid cloud session entries');
            await database.sessions.put(page.session);
            current.sessionVersion = page.sessionVersion;
          }
        }
      }
      await database.cloudState.put(current);
      return true;
    });
    if (committed && operations.length < batchSize && page.changes.length < 200) return;
  }
}
