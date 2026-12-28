import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { StudyDatabase } from '../db';
import { readCompanion, saveCompanion } from './cloud';
import { request } from '../cloud';

vi.mock('../cloud', () => ({ request: vi.fn() }));

it.each(['read', 'save'])('protects a newer local edit from a delayed %s response', async (operation) => {
  vi.stubGlobal('navigator', { onLine: true });
  const db = new StudyDatabase('listen-' + operation);
  const account = {} as Session;
  const draft = {
    collectionId: 'source-' + 'a'.repeat(64),
    active: null,
    tracks: [],
    revision: 1,
    mutationId: crypto.randomUUID(),
  };
  const newer = { ...draft, mutationId: crypto.randomUUID(), pending: true };
  try {
    vi.mocked(request).mockImplementationOnce(async () => {
      await db.listenCompanions.put(newer);
      const old = { ...draft, revision: 2 };
      return Response.json(operation === 'read' ? [{ companion: old }] : old);
    });
    const result =
      operation === 'read'
        ? await readCompanion(account, db, draft.collectionId)
        : await saveCompanion(account, db, draft);
    expect(result).toEqual(newer);
    expect(await db.listenCompanions.get(draft.collectionId)).toEqual(newer);
  } finally {
    vi.unstubAllGlobals();
    await db.delete();
  }
});
