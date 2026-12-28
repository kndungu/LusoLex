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
  account: Session,
  database: StudyDatabase,
  collectionId: string,
  signal?: AbortSignal,
) {
  const cached = await database.listenCompanions.get(collectionId);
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
export async function saveCompanion(account: Session, database: StudyDatabase, record: Companion) {
  const companion = companionSchema.parse({
    ...record,
    mutationId: record.mutationId ?? crypto.randomUUID(),
  });
  await database.listenCompanions.put({ ...companion, pending: true });
  if (!navigator.onLine) return companion;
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
