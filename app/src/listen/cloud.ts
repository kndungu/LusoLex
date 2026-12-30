import { z } from 'zod';
import type { Session } from '@supabase/supabase-js';
import type { StudyDatabase } from '../db';
import { request } from '../cloud';
import { companionSchema, candidateSchema, type Companion } from './model';

export async function discoverRecording(
  account: Session,
  query: string,
  region: string,
  signal?: AbortSignal,
  videoId?: string,
) {
  const response = await request('/functions/v1/youtube-discovery', account, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({ query, region, videoId }),
  });
  return z
    .array(candidateSchema)
    .max(5)
    .parse(await response.json());
}
export async function readCompanion(
  account: Session | undefined,
  database: StudyDatabase,
  collectionId: string,
  signal?: AbortSignal,
) {
  const cached = await database.listenCompanions.get(collectionId);
  if (!account) return cached ?? {collectionId,revision:0,active:null,tracks:[]};
  if (cached?.pending) return cached;
  const result = await request(
    '/rest/v1/study_listen_companions?select=companion&collection_id=eq.' + encodeURIComponent(collectionId),
    account,
    { signal },
  );
  const rows = await result.json();
  signal?.throwIfAborted();
  const remote = rows[0]
    ? companionSchema.parse(rows[0].companion)
    : ({ collectionId, revision: 0, active: null, tracks: [] } satisfies Companion);
  if (remote.collectionId !== collectionId) throw new Error('Wrong listening collection.');
  return database.transaction('rw', database.listenCompanions, async () => {
    signal?.throwIfAborted();
    const latest = await database.listenCompanions.get(collectionId);
    if (latest && (latest.pending || latest.revision > remote.revision)) return latest;
    await database.listenCompanions.put(remote);
    return remote;
  });
}
export async function saveCompanion(account: Session | undefined, database: StudyDatabase, record: Companion) {
  const companion = companionSchema.parse({
    ...record,
    mutationId: record.mutationId ?? crypto.randomUUID(),
  });
  if(!account) {
    await database.listenCompanions.put(companion);
    return companion;
  }
  await database.listenCompanions.put({ ...companion, pending: true });
  if (!navigator.onLine) return companion;
  const result = await sendCompanion(account, companion);
  return database.transaction('rw', database.listenCompanions, async () => {
    const latest = await database.listenCompanions.get(companion.collectionId);
    if (
      latest &&
      (latest.revision > result.revision || (latest.pending && latest.mutationId !== companion.mutationId))
    )
      return latest;
    await database.listenCompanions.put(result);
    return result;
  });
}

// Stage every tap locally. Only one request runs at a time, and intervening
// taps collapse into a single snapshot based on the acknowledged revision.
export function trackWriter(account: Session | undefined, database: StudyDatabase, initial: Companion) {
  let base = initial;
  let latest: Companion | undefined;
  let staging = Promise.resolve();
  const owned = new Set<string>();
  function stage(track: Companion['tracks'][number]) {
    const mutationId = crypto.randomUUID();
    owned.add(mutationId);
    latest = companionSchema.parse({
      ...base,
      mutationId,
      tracks: base.tracks.map((t) => (t.videoId === track.videoId ? track : t)),
    });
    const snapshot = latest;
    staging = staging.then(async () => {
      await database.listenCompanions.put({ ...snapshot, revision: base.revision, pending: Boolean(account) });
    });
  }
  async function flush() {
    while (latest) {
      const current = latest;
      latest = undefined;
      await staging;
      if (latest) continue;
      const snapshot = { ...current, revision: base.revision };
      if (!account) { base=snapshot; continue; }
      if (!navigator.onLine) return { ...snapshot, pending: true };
      const response = await sendCompanion(account, snapshot);
      base = response;
      await database.transaction('rw', database.listenCompanions, async () => {
        const local = await database.listenCompanions.get(base.collectionId);
        if (!local?.mutationId || !owned.has(local.mutationId)) return;
        await database.listenCompanions.put(
          local.mutationId === current.mutationId ? base : { ...local, revision: base.revision },
        );
      });
    }
    return base;
  }
  function resume() {
    if (!base.mutationId) throw new Error('Missing local save identifier.');
    owned.add(base.mutationId);
    latest = base;
  }
  return { stage, flush, resume };
}

async function sendCompanion(account: Session, companion: Companion) {
  const response = await request('/rest/v1/rpc/save_lusolex_listen', account, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      collection: companion.collectionId,
      base_revision: companion.revision,
      mutation: companion.mutationId,
      data: companion,
    }),
  });
  const result = companionSchema.parse(await response.json());
  if (result.collectionId !== companion.collectionId) throw new Error('Wrong listening collection.');
  return result;
}
