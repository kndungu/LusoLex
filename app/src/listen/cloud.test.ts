import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { StudyDatabase } from '../db';
import { readCompanion, saveCompanion, trackWriter } from './cloud';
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

it('coalesces taps while saving, persists the newest draft offline and resumes on another device', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const db = new StudyDatabase('timing-writer');
  const second = new StudyDatabase('timing-reader');
  const account = {} as Session;
  const track = {
    videoId: 'abcdefghijk',
    lines: ['One', 'Two'],
    cues: [],
    offsetMs: 0,
    english: ['One', 'Two'],
  };
  const initial = {
    collectionId: 'source-' + 'a'.repeat(64),
    active: track.videoId,
    tracks: [track],
    revision: 2,
  };
  const batch = trackWriter(account, db, initial);
  const change = (ms: number) => ({
    ...track,
    timingDraft: { selected: 1, cues: [{ line: 0, startMs: ms }], offsetMs: 0 },
  });
  const revisions: number[] = [];
  try {
    vi.mocked(request).mockImplementation(async (_url, _account, options) => {
      const { base_revision, data } = JSON.parse(String(options?.body));
      revisions.push(base_revision);
      if (base_revision === 2) {
        batch.stage(change(250));
        batch.stage(change(500));
      }
      return Response.json({ ...data, revision: base_revision + 1 });
    });
    batch.stage(change(0));
    const result = await batch.flush();
    expect(revisions).toEqual([2, 3]);
    expect(result.tracks[0]).toEqual(change(500));
    vi.stubGlobal('navigator', { onLine: false });
    const offline = trackWriter(account, db, result);
    offline.stage(change(750));
    await offline.flush();
    const cached = await db.listenCompanions.get(initial.collectionId);
    expect(cached?.pending).toBe(true);
    vi.stubGlobal('navigator', { onLine: true });
    const retry = trackWriter(account, db, cached!);
    retry.resume();
    const saved = await retry.flush();
    vi.mocked(request).mockResolvedValueOnce(Response.json([{ companion: saved }]));
    const remote = await readCompanion(account, second, initial.collectionId);
    expect(remote.tracks[0]).toEqual(change(750));
    expect(remote.revision).toBe(5);
    expect((await db.listenCompanions.get(initial.collectionId))?.pending).toBeFalsy();
  } finally {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
    await db.delete();
    await second.delete();
  }
});
