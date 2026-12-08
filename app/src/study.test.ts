import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { makeBackup, previewBackup, restoreBackup } from './backup';
import {
  activatePack, advanceSession, initialize, installPack, readStudy, saveDraft,
  startSession, StudyDatabase, submitAnswer, updateSettings,
} from './db';
import { digest, verifyBundle } from './pack';
import { practice } from './practice';
import { coverage, dailyPlan, dayKey, defaultSettings, gradeAnswer, schedule } from './study';

const FIRST_DAY = new Date('2026-02-25T13:00:00.000Z');
const databases: StudyDatabase[] = [];
function newDb() {
  const database = new StudyDatabase(crypto.randomUUID());
  databases.push(database);
  return database;
}
afterEach(async () => { await Promise.all(databases.splice(0).map((database) => database.delete())); });

describe('grading and scheduling', () => {
  it('distinguishes accent corrections from wrong words', () => {
    expect(gradeAnswer('  XÍCARA!  ', ['xícara'])).toBe('correct');
    expect(gradeAnswer('xicara', ['xícara'])).toBe('near_miss');
    expect(gradeAnswer('xicaro', ['xícara'])).toBe('incorrect');
  });

  it('respects local day boundaries and the daily quota', () => {
    const nearMidnight = new Date('2026-06-02T00:01:00Z');
    expect(dayKey(nearMidnight, 'Europe/Lisbon')).toBe('2026-06-02');
    expect(dayKey(nearMidnight, 'America/Sao_Paulo')).toBe('2026-06-01');
    for (const quota of [0, 40, 60]) {
      const plan = dailyPlan(practice, [], [], { ...defaultSettings, dailyNew: quota }, FIRST_DAY);
      expect(plan.next.length).toBe(quota === 0 ? 0 : 8);
      expect(plan.allowance).toBe(quota);
    }
  });

  it('requires all mapped senses and keeps unresolved tokens in the denominator', () => {
    const next = new Date('2026-02-27T13:00:00.000Z');
    const mastered = schedule('a', 'meaning', schedule('a', 'meaning', undefined, 'correct', Rating.Easy, FIRST_DAY, .9),
      'correct', Rating.Good, next, .9);
    const groups = [
      { segment_ms: 0, count: 6, entry_ids: ['a'] },
      { segment_ms: 0, count: 2, entry_ids: ['a', 'b'] },
      { segment_ms: 300000, count: 2, entry_ids: [] },
    ];
    expect(coverage({ ...practice, coverage: groups }, [mastered], next).fraction).toBe(0.6);
    expect(coverage(practice, [mastered], next).fraction).toBeNull();
  });
});

describe('study storage', () => {
  it('saves draft and feedback, records a double submit once, and puts due review before learning', async () => {
    const database = newDb();
    await Promise.all([initialize(database), initialize(database)]);
    await expect(startSession(practice.key, 'learn', false, FIRST_DAY, database)).resolves.toBe(true);
    const sessionId = (await readStudy(database)).session!.sessionId;
    await advanceSession(sessionId, 0, {}, FIRST_DAY, database);
    await saveDraft(sessionId, 1, 'window', database);
    expect((await readStudy(database)).session?.draft).toBe('window');
    await Promise.all([
      submitAnswer(sessionId, 1, 'window', FIRST_DAY, database),
      submitAnswer(sessionId, 1, 'rain', FIRST_DAY, database),
    ]);
    expect((await readStudy(database)).session?.feedback?.result).toBe('correct');
    await Promise.all([
      advanceSession(sessionId, 1, {}, FIRST_DAY, database),
      advanceSession(sessionId, 1, {}, FIRST_DAY, database),
    ]);
    const result = await readStudy(database);
    expect(result.reviews).toHaveLength(1);
    expect(result.introductions).toHaveLength(1);
    expect(result.progress).toHaveLength(2);
    expect(result.session?.cursor).toBe(2);

    const other = newDb();
    await initialize(other);
    await updateSettings({ ...defaultSettings, dailyNew: 0 }, other);
    expect(await startSession(practice.key, 'learn', false, FIRST_DAY, other)).toBe(false);
    const backup = previewBackup(JSON.parse(JSON.stringify(await makeBackup(database))));
    await expect(restoreBackup(backup, false, other)).resolves.toBe(1);
    await expect(restoreBackup(backup, false, other)).resolves.toBe(0);
    expect((await readStudy(other)).progress).toHaveLength(2);
    await expect(startSession(practice.key, 'learn', false, FIRST_DAY, other)).resolves.toBe(true);
    expect((await readStudy(other)).session?.type).toBe('review');
  });
});

async function buildFixture(version = '1.0.0') {
  const rawAudio = Uint8Array.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]);
  const audioHash = await digest(rawAudio.buffer);
  const entry = {
    ...practice.entries[0], id: 'test-janela', distractors: undefined, frequency: 1, first_ms: 1000,
    pronunciation: { ipa: 'test', convention: 'phonemic', evidence: 'Test fixture only', status: 'verified' },
    media: { word_audio: 'media/a.mp3', example_audio: 'media/a.mp3', no_image_reason: 'Functional test fixture' },
  };
  const makeFile = async (path: string, value: unknown) => {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    return {
      descriptor: { path, sha256: await digest(bytes.buffer), bytes: bytes.byteLength },
      payload: { path, base64: Buffer.from(bytes).toString('base64') },
    };
  };
  const entries = await makeFile('entries.json', [entry]);
  const coverage = await makeFile('coverage.json', [{ segment_ms: 0, count: 1, entry_ids: [entry.id] }]);
  return {
    manifest: {
      pack_id: 'pack-check', title: 'Verification fixture', version, schema_version: '1.0.0',
      app_compatibility: 'lusolex-pwa/1', status: 'pilot', source_sha256: '0'.repeat(64), edition: 'Test file',
      locale: 'pt-BR', rights: 'Test fixture only', entry_count: 1, eligible_token_count: 1, created_at: '2026-02-25T13:00:00Z',
      files: [entries.descriptor, coverage.descriptor, {
        path: 'media/a.mp3', sha256: audioHash, bytes: rawAudio.byteLength,
        review: { sha256: audioHash, provenance: 'Synthetic unit test header', rights: 'Test fixture only' },
      }],
    },
    payload: [entries.payload, coverage.payload, { path: 'media/a.mp3', base64: Buffer.from(rawAudio).toString('base64') }],
  };
}

describe('pack integrity', () => {
  it('stages and verifies bytes, installs idempotently and supports rollback', async () => {
    const database = newDb();
    await initialize(database);
    const first = await verifyBundle(await buildFixture());
    expect(first.pack.entries[0].media.word_audio).toBe(first.assets[0].id);
    await expect(installPack(first.pack, first.assets, database)).resolves.toBe(true);
    await expect(installPack(first.pack, first.assets, database)).resolves.toBe(false);
    const next = await verifyBundle(await buildFixture('1.0.1'));
    await installPack(next.pack, next.assets, database);
    expect((await readStudy(database)).packs.find(({ id }) => id === first.pack.id)?.version).toBe('1.0.1');
    await activatePack(first.pack.key, database);
    expect((await readStudy(database)).packs.find(({ id }) => id === first.pack.id)?.version).toBe('1.0.0');
  });

  it('permits a text-only draft without weakening the audio and coverage requirements for a pilot', async () => {
    const draft = await buildFixture('0.1.0');
    const entry = {
      ...practice.entries[0], id: 'test-janela', frequency: 1, first_ms: 1000, media: {},
    };
    const encode = async (path: string, value: unknown) => {
      const bytes = new TextEncoder().encode(JSON.stringify(value));
      return {
        descriptor: { path, sha256: await digest(bytes.buffer), bytes: bytes.byteLength },
        payload: { path, base64: Buffer.from(bytes).toString('base64') },
      };
    };
    const [entries, coverage] = await Promise.all([
      encode('entries.json', [entry]), encode('coverage.json', []),
    ]);
    const input = {
      manifest: { ...draft.manifest, status: 'draft', eligible_token_count: 0,
        files: [entries.descriptor, coverage.descriptor] },
      payload: [entries.payload, coverage.payload],
    };
    const database = newDb();
    await initialize(database);
    const verifiedDraft = await verifyBundle(input);
    await installPack(verifiedDraft.pack, verifiedDraft.assets, database);
    expect((await readStudy(database)).packs.find(({ id }) => id === 'pack-check')?.kind).toBe('draft');
    const verifiedPilot = await verifyBundle(await buildFixture('1.0.0'));
    await installPack(verifiedPilot.pack, verifiedPilot.assets, database);
    expect((await readStudy(database)).packs.find(({ id }) => id === 'pack-check')?.kind).toBe('pilot');
    await expect(verifyBundle({ ...input, manifest: { ...input.manifest, status: 'pilot' } })).rejects.toThrow();
    await expect(verifyBundle({ ...draft, manifest: { ...draft.manifest, status: 'draft' } })).rejects.toThrow('text only');
  });

  it('rejects tampered bytes, duplicate paths, traversal, missing media review and bad denominators', async () => {
    const fixture = await buildFixture();
    const tampered = structuredClone(fixture);
    tampered.payload[2].base64 = Buffer.alloc(10).toString('base64');
    await expect(verifyBundle(tampered)).rejects.toThrow('Checksum mismatch');
    await expect(verifyBundle({ ...fixture, payload: [...fixture.payload, fixture.payload[0]] })).rejects.toThrow('Duplicate');
    await expect(verifyBundle({ ...fixture, payload: [{ ...fixture.payload[0], path: 'media/../entries.json' }] })).rejects.toThrow();
    const missingReview = structuredClone(fixture);
    for (const file of missingReview.manifest.files) if ('review' in file) Reflect.deleteProperty(file, 'review');
    await expect(verifyBundle(missingReview)).rejects.toThrow('Missing media review');
    await expect(verifyBundle({ ...fixture, manifest: { ...fixture.manifest, eligible_token_count: 10 } })).rejects.toThrow('denominator');
  });
});
