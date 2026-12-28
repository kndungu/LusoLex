import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { makeBackup, previewBackup, restoreBackup } from './backup';
import {
  activatePack, advanceSession, endSession, initialize, installPack, readStudy, saveDraft,
  startSession, StudyDatabase, submitAnswer, updateSettings,
} from './db';
import { digest, verifyBundle } from './pack';
import { syncPackCatalog } from './pack-catalog';
import { practice } from './practice';
import { sharedVisualDigest, availableSkills, coverage, dailyPlan, dayKey, defaultSettings, globalDailyPlan, gradeAnswer, isStudyReady, makePrompt, schedule } from './study';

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

  it('accepts straight and smart apostrophes while keeping contractions distinct', () => {
    expect(gradeAnswer("let's", ['let’s'])).toBe('correct');
    expect(gradeAnswer('LET’S!', ["let's"])).toBe('correct');
    expect(gradeAnswer('letʼs', ['let’s'])).toBe('correct');
    expect(gradeAnswer('lets', ['let’s'])).toBe('incorrect');
    expect(gradeAnswer('d’água', ["d'água"])).toBe('correct');
    expect(gradeAnswer("d'agua", ['d’água'])).toBe('near_miss');
  });

  it('accepts omitted bracketed annotations and keeps the main answer and any supplied notes accurate', () => {
    expect(gradeAnswer('the', ['the (feminine singular)'])).toBe('correct');
    expect(gradeAnswer('THE (feminine singular)', ['the (feminine singular)'])).toBe('correct');
    expect(gradeAnswer('the (masculine singular)', ['the (feminine singular)'])).toBe('incorrect');
    expect(gradeAnswer('the (feminine)', ['the (feminine) [singular]'])).toBe('correct');
    expect(gradeAnswer('the', ['the (article [feminine singular])'])).toBe('correct');
    expect(gradeAnswer('to speak', ['to (informally) speak'])).toBe('correct');
    expect(gradeAnswer('xicara', ['xícara [noun]'])).toBe('near_miss');
    expect(gradeAnswer('a', ['the (feminine singular)'])).toBe('incorrect');
    expect(gradeAnswer('', ['(feminine singular)'])).toBe('incorrect');
    expect(gradeAnswer('the (anything)', ['the'])).toBe('incorrect');
  });

  it('does not present an accepted short translation as a distractor', () => {
    const [base] = practice.entries;
    const correct = { ...base, id: 'annotated', lemma: 'a', gloss: 'the (feminine singular)', gloss_variants: [], distractors: ['short', 'wrong'] };
    const short = { ...base, id: 'short', lemma: 'o', gloss: 'the', gloss_variants: [] };
    const wrong = { ...base, id: 'wrong', lemma: 'um', gloss: 'a', gloss_variants: [] };
    const prompt = makePrompt(correct, 'meaning', { ...practice, entries: [correct, short, wrong] }, { scaffold: true });
    expect(prompt.choices).toEqual(['a', 'the (feminine singular)']);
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

  it('protects new introductions during review backlogs while keeping the daily quota account-wide', () => {
    const older = { ...practice, id: 'older', key: 'older@1.0.0', entries: Array.from({ length: 60 }, (_, index) => ({
      ...practice.entries[0], id: `older-${index}`, example: undefined,
    })) };
    const introductions = older.entries.map(({ id }) => ({ entryId: id, introducedAt: '2026-02-24T13:00:00Z' }));
    const settings = { ...defaultSettings, dailyNew: 10 };
    const backlog = globalDailyPlan([older, practice], practice, introductions, [], settings, FIRST_DAY);
    expect(backlog.due.length).toBe(60);
    expect(backlog.target).toBe(10);
    expect(backlog.next).toHaveLength(8);
    const today = { entryId: practice.entries[0].id, introducedAt: FIRST_DAY.toISOString() };
    const continued = globalDailyPlan([older, practice], practice, [...introductions, today], [], settings, FIRST_DAY);
    expect(continued.next).toHaveLength(7);
    expect(continued.next.every(({ id }) => id !== today.entryId)).toBe(true);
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
  it('credits a meaning answer with a grammatical annotation omitted in a normal lesson', async () => {
    const database = newDb();
    await initialize(database);
    const pack = {
      ...practice, id: 'article-fixture', key: 'article-fixture@1.0.0', entries: [{
        ...practice.entries[0], id: 'pt-article-definite-fsg', lemma: 'a', gloss: 'the (feminine singular)',
        gloss_variants: [], distractors: undefined,
      }],
    };
    await installPack(pack, [], database);
    await startSession(pack.key, 'learn', false, FIRST_DAY, database);
    const session = (await readStudy(database)).sessions[0]!;
    await advanceSession(session.sessionId, 0, {}, FIRST_DAY, database);
    await submitAnswer(session.sessionId, 1, 'the', FIRST_DAY, database);
    expect((await readStudy(database)).sessions[0]?.feedback?.result).toBe('correct');
  });

  it('grades a typed vamos translation in a saved lesson', async () => {
    const database = newDb();
    await initialize(database);
    const pack = {
      ...practice, id: 'vamos-fixture', key: 'vamos-fixture@1.0.0', entries: [{
        ...practice.entries[0], id: 'pt-vamos-exhortative', lemma: 'vamos', locale: 'pt-PT' as const,
        gloss: 'let’s', gloss_variants: [],
        distractors: undefined,
      }],
    };
    await installPack(pack, [], database);
    await expect(startSession(pack.key, 'learn', false, FIRST_DAY, database)).resolves.toBe(true);
    const session = (await readStudy(database)).sessions[0]!;
    await advanceSession(session.sessionId, 0, {}, FIRST_DAY, database);
    await submitAnswer(session.sessionId, 1, "let's", FIRST_DAY, database);
    expect((await readStudy(database)).sessions[0]?.feedback?.result).toBe('correct');
  });

  it('saves draft and feedback, records a double submit once, and allows explicit review when learning quota is zero', async () => {
    const database = newDb();
    await Promise.all([initialize(database), initialize(database)]);
    await expect(startSession(practice.key, 'learn', false, FIRST_DAY, database)).resolves.toBe(true);
    const sessionId = (await readStudy(database)).sessions[0]!.sessionId;
    await advanceSession(sessionId, 0, {}, FIRST_DAY, database);
    await advanceSession(sessionId, 1, {}, FIRST_DAY, database);
    await advanceSession(sessionId, 2, {}, FIRST_DAY, database);
    await saveDraft(sessionId, 3, 'window', database);
    expect((await readStudy(database)).sessions[0]?.draft).toBe('window');
    await Promise.all([
      submitAnswer(sessionId, 3, 'window', FIRST_DAY, database),
      submitAnswer(sessionId, 3, 'rain', FIRST_DAY, database),
    ]);
    expect((await readStudy(database)).sessions[0]?.feedback?.result).toBe('correct');
    await Promise.all([
      advanceSession(sessionId, 3, {}, FIRST_DAY, database),
      advanceSession(sessionId, 3, {}, FIRST_DAY, database),
    ]);
    const result = await readStudy(database);
    expect(result.reviews).toHaveLength(1);
    expect(result.introductions).toHaveLength(3);
    expect(result.progress).toHaveLength(3);
    expect(result.sessions[0]?.cursor).toBe(4);

    const other = newDb();
    await initialize(other);
    await updateSettings({ ...defaultSettings, dailyNew: 0 }, other);
    expect(await startSession(practice.key, 'learn', false, FIRST_DAY, other)).toBe(false);
    const backup = previewBackup(JSON.parse(JSON.stringify(await makeBackup(database))));
    await expect(restoreBackup(backup, false, other)).resolves.toBe(1);
    await expect(restoreBackup(backup, false, other)).resolves.toBe(0);
    expect((await readStudy(other)).progress).toHaveLength(3);
    await expect(startSession(practice.key, 'learn', false, FIRST_DAY, other)).resolves.toBe(false);
    await expect(startSession(practice.key, 'review', false, FIRST_DAY, other)).resolves.toBe(true);
    expect((await readStudy(other)).sessions[0]?.type).toBe('review');
  });
});

async function fixtureJson(path: string, value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return {
    descriptor: { path, sha256: await digest(bytes.buffer), bytes: bytes.byteLength },
    payload: { path, base64: Buffer.from(bytes).toString('base64') },
  };
}

async function buildFixture(version = '1.0.0', expressionTokenFrequency?: number) {
  const rawAudio = Uint8Array.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]);
  const audioHash = await digest(rawAudio.buffer);
  const entry = {
    ...practice.entries[0], id: 'test-janela', distractors: undefined, frequency: 1, first_ms: 1000,
    ...(expressionTokenFrequency === undefined ? {} : { pos: 'expression', token_frequency: expressionTokenFrequency }),
    pronunciation: { ipa: 'test', convention: 'phonemic', evidence: 'Test fixture only', status: 'verified' },
    media: { word_audio: 'media/a.mp3', example_audio: 'media/a.mp3', no_image_reason: 'Functional test fixture' },
  };
  const entries = await fixtureJson('entries.json', [entry]);
  const tokenCount = Math.max(1, expressionTokenFrequency ?? 1);
  const coverage = await fixtureJson('coverage.json', [
    { segment_ms: 0, count: tokenCount, entry_ids: expressionTokenFrequency === 0 ? [] : [entry.id] },
  ]);
  return {
    manifest: {
      pack_id: 'pack-check', title: 'Verification fixture', version, schema_version: '1.0.0',
      app_compatibility: 'lusolex-pwa/1', status: 'pilot', source_sha256: '0'.repeat(64), edition: 'Test file',
      locale: 'pt-BR', rights: 'Test fixture only', entry_count: 1, eligible_token_count: tokenCount, created_at: '2026-02-25T13:00:00Z',
      files: [entries.descriptor, coverage.descriptor, {
        path: 'media/a.mp3', sha256: audioHash, bytes: rawAudio.byteLength,
        review: { sha256: audioHash, provenance: 'Synthetic unit test header', rights: 'Test fixture only' },
      }],
    },
    payload: [entries.payload, coverage.payload, { path: 'media/a.mp3', base64: Buffer.from(rawAudio).toString('base64') }],
  };
}

describe('pack integrity', () => {
  it('upgrades a pilot to a partially populated full-film preview without losing study history', async () => {
    const database = newDb();
    await initialize(database);
    const pilot = await buildFixture('0.2.0');
    const initial = await verifyBundle(pilot);
    await installPack(initial.pack, initial.assets, database);
    await startSession(initial.pack.key, 'learn', false, FIRST_DAY, database);
    const plan = (await readStudy(database)).sessions[0]!;
    await advanceSession(plan.sessionId, 0, {}, FIRST_DAY, database);
    await submitAnswer(plan.sessionId, 1, initial.pack.entries[0].gloss, FIRST_DAY, database);
    await advanceSession(plan.sessionId, 1, {}, FIRST_DAY, database);
    const reviewed = (await readStudy(database)).reviews;
    expect(reviewed).toHaveLength(1);

    const [existing] = JSON.parse(Buffer.from(pilot.payload[0].base64, 'base64').toString('utf8'));
    const bare = { id: 'test-cavalo', lemma: 'cavalo', pos: 'noun', gloss: 'horse', register: 'Neutral',
      locale: 'pt-BR', forms: ['cavalo'], accepted: [], frequency: 1, first_ms: 10_000 };
    const entries = await fixtureJson('entries.json', [existing, bare]);
    const completeCoverage = await fixtureJson('coverage.json', [existing.id, bare.id].map((id) =>
      ({ segment_ms: 0, count: 1, entry_ids: [id] })));
    const bundle = {
      manifest: { ...pilot.manifest, status: 'preview', version: '0.3.0', eligible_token_count: 2, entry_count: 2,
        files: [entries.descriptor, completeCoverage.descriptor, pilot.manifest.files[2]] },
      payload: [entries.payload, completeCoverage.payload, pilot.payload[2]],
    };
    const upgraded = await verifyBundle(bundle);
    expect(upgraded.assets).toEqual(initial.assets);
    expect(availableSkills(upgraded.pack.entries[1], false)).toEqual(['meaning', 'production-native']);
    await installPack(upgraded.pack, upgraded.assets, database);
    const snapshot = await readStudy(database);
    expect(snapshot.packs.find(({ id }) => id === initial.pack.id)?.kind).toBe('preview');
    expect(snapshot.reviews).toEqual(reviewed);
    expect(snapshot.sessions[0]?.packKey).toBe(initial.pack.key);
    expect(await database.assets.count()).toBe(1);
    const [ready, incomplete] = upgraded.pack.entries;
    expect(isStudyReady(ready, upgraded.pack)).toBe(true);
    expect(isStudyReady({ ...ready, comparison: {
      lemma: 'janela', accepted: [], example: ready.example!, production: true,
    } }, upgraded.pack)).toBe(false);
    const scheduled = dailyPlan(upgraded.pack, [{ entryId: incomplete.id, introducedAt: FIRST_DAY.toISOString() }],
      [], defaultSettings, FIRST_DAY);
    expect(scheduled.studyReady).toBe(1);
    expect(scheduled.next).toEqual([ready]);
    expect(scheduled.due).toEqual([]);

    await endSession(plan.sessionId, database);
    // This represents a session saved by the earlier preview version.
    const oldSession = crypto.randomUUID();
    await database.sessions.put({
      id: 'active', sessionId: oldSession, packKey: upgraded.pack.key, type: 'review', cursor: 0,
      prompts: [makePrompt(incomplete, 'meaning', upgraded.pack), makePrompt(ready, 'meaning', upgraded.pack)],
      draft: '', createdAt: FIRST_DAY.toISOString(),
    });
    await submitAnswer(oldSession, 0, incomplete.gloss, FIRST_DAY, database);
    await initialize(database);
    await initialize(database);
    const resumed = await readStudy(database);
    expect(resumed.reviews).toHaveLength(2);
    expect(resumed.reviews.find(({ id }) => id === `${oldSession}:0`)?.result).toBe('correct');
    expect(resumed.sessions[0]?.prompts.slice(resumed.sessions[0].cursor).map(({ entryId }) => entryId)).toEqual([ready.id]);
    expect(resumed.sessions[0]?.feedback).toBeUndefined();
    await expect(verifyBundle({ ...bundle, manifest: { ...bundle.manifest, status: 'complete' } }))
      .rejects.toThrow('Missing study example');
  });

  it('keeps expression occurrences and token coverage separate', async () => {
    for (const tokenFrequency of [0, 3]) {
      const { pack } = await verifyBundle(await buildFixture('1.0.0', tokenFrequency));
      expect(pack.entries[0].frequency).toBe(1);
      expect(pack.entries[0].token_frequency).toBe(tokenFrequency);
      expect(pack.coverage[0].entry_ids).toEqual(tokenFrequency ? ['test-janela'] : []);
    }
  });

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

it('syncs a film and course from a catalog, shares learning and keeps the previous release on a bad update', async () => {
  const database = newDb();
  await initialize(database);
  const film = await buildFixture();
  const [entry] = JSON.parse(Buffer.from(film.payload[0].base64, 'base64').toString('utf8'));
  delete entry.frequency;
  delete entry.first_ms;
  entry.comparison = {
    lemma: entry.lemma, accepted: [entry.lemma], example: entry.example, pronunciation: entry.pronunciation,
    word_audio: 'media/a.mp3', example_audio: 'media/a.mp3',
  };
  const records = await Promise.all([fixtureJson('entries.json', [entry]), fixtureJson('coverage.json', [])]);
  const { source_sha256: _source, ...base } = film.manifest;
  const course = {
    manifest: {
      ...base, status: 'complete', collection_type: 'course', pack_id: 'course-check', eligible_token_count: 0,
      files: [...records.map((record) => record.descriptor), film.manifest.files[2]],
    },
    payload: [...records.map((record) => record.payload), film.payload[2]],
  };
  const catalog = {
    schema_version: '1.0.0', default_collection: 'pack-check',
    packs: await Promise.all([film, course].map(async (bundle) => ({
      id: bundle.manifest.pack_id, version: bundle.manifest.version, filename: `${bundle.manifest.pack_id}.json`,
      manifest_sha256: (await verifyBundle(bundle)).pack.manifestHash!,
    }))),
  };
  const files = new Map<string, unknown>([
    ['/pack-catalog.json', catalog], ['/collection-packs/pack-check.json', film],
    ['/collection-packs/course-check.json', course],
  ]);
  const requests: string[] = [];
  const fetchPack: typeof fetch = async (url) => {
    requests.push(String(url));
    const data = files.get(String(url));
    return data ? Response.json(data) : new Response(null, { status: 404 });
  };
  expect(await syncPackCatalog(database, fetchPack)).toEqual({ defaultCollection: 'pack-check', failures: [] });
  expect(await database.assets.count()).toBe(1);
  const installed = await readStudy(database);
  const installedCourse = installed.packs.find(({ kind }) => kind === 'course')!;
  expect(installedCourse.coverage).toEqual([]);
  await startSession('course-check@1.0.0', 'learn', false, FIRST_DAY, database);
  const sessionId = (await readStudy(database)).sessions[0]!.sessionId;
  await advanceSession(sessionId, 0, {}, FIRST_DAY, database);
  await submitAnswer(sessionId, 1, entry.gloss, FIRST_DAY, database);
  await advanceSession(sessionId, 1, {}, FIRST_DAY, database);
  await advanceSession(sessionId, 2, { skipListening: true }, FIRST_DAY, database);
  const learned = await readStudy(database);
  const installedFilm = learned.packs.find(({ id }) => id === 'pack-check')!;
  expect(dailyPlan(installedFilm, learned.introductions, learned.progress, learned.config, FIRST_DAY).next).toEqual([]);
  expect(learned.reviews).toMatchObject([{ entryId: entry.id, skill: 'meaning', result: 'correct' }]);
  expect(learned.progress.map(({ skill }) => skill)).toEqual(['meaning']);
  expect(dailyPlan(installedFilm, learned.introductions, learned.progress, learned.config, new Date(FIRST_DAY.getTime() + 3 * 86400000)).due.some(({ skill }) => skill !== 'meaning')).toBe(true);

  requests.length = 0;
  await syncPackCatalog(database, fetchPack);
  expect(requests).toEqual(['/pack-catalog.json']);
  catalog.packs[0].version = '2.0.0';
  const update = await syncPackCatalog(database, fetchPack);
  expect(update?.failures).toEqual(['pack-check@2.0.0: The download differs from the catalog manifest.']);
  expect((await readStudy(database)).packs.find(({ id }) => id === 'pack-check')?.key).toBe('pack-check@1.0.0');
  expect((await readStudy(database)).reviews).toEqual(learned.reviews);
});

describe('shared exercise model', () => {
  it('separates auditory comprehension, dictation and productive recall', () => {
    const entry = { ...practice.entries[0], media: { word_audio: 'word' } };
    const pack = { ...practice, entries: [entry] };
    expect(makePrompt(entry, 'meaning', pack).choices).toBeUndefined();
    expect(makePrompt(entry, 'listening-meaning', pack)).toMatchObject({ answers: ['window'], audio: 'word' });
    expect(makePrompt(entry, 'listening', pack)).toMatchObject({ answers: ['janela'], audio: 'word' });
    expect(makePrompt(entry, 'production-native', pack)).toMatchObject({ cue: 'window', answers: ['janela'] });
    expect(availableSkills({ ...entry, pos: 'determiner' }, false)).not.toContain('production-native');
    expect(gradeAnswer('avó', ['avô'])).toBe('incorrect');
    expect(gradeAnswer('coracao', ['coração'])).toBe('near_miss');
  });

  it('does not establish delayed recall from assisted recognition', () => {
    const first = schedule('word', 'meaning', undefined, 'correct', Rating.Hard, FIRST_DAY, .9, true);
    const later = new Date(FIRST_DAY.getTime() + 2 * 86400000);
    const second = schedule('word', 'meaning', first, 'correct', Rating.Hard, later, .9, true);
    expect(second.delayedRecall).toBe(false);
    const third = schedule('word', 'meaning', second, 'correct', Rating.Good, new Date(later.getTime() + 86400000), .9);
    expect(third.delayedRecall).toBe(true);
  });

  it('interleaves introduction and independent recall and gradually exposes new skills', async () => {
    const database = newDb();
    await initialize(database);
    await startSession(practice.key, 'learn', false, FIRST_DAY, database);
    const session = (await readStudy(database)).sessions[0]!;
    expect(session.prompts.slice(0, 6).map(({ skill }) => skill)).toEqual([
      'introduce', 'introduce', 'introduce', 'meaning', 'meaning', 'meaning',
    ]);
    expect(session.prompts[3].entryId).toBe(session.prompts[0].entryId);
    const intro = { entryId: practice.entries[0].id, introducedAt: FIRST_DAY.toISOString() };
    expect(dailyPlan(practice, [intro], [], defaultSettings, FIRST_DAY).due.map(({ skill }) => skill)).toEqual(['meaning']);
    const future = new Date(FIRST_DAY.getTime() + 5 * 86400000);
    const due = globalDailyPlan([practice], practice, [intro], [], defaultSettings, future).due;
    expect(due.filter(({ skill }) => skill !== 'meaning')).toHaveLength(1);
  });
});

describe('advanced exercise formats', () => {
  it('uses a picture, Portuguese definition and full spoken sentence only with applicable evidence', () => {
    const entry = { ...practice.entries[0], media: { image: 'window', word_audio: 'word', example_audio: 'sentence' } };
    const pack = { ...practice, entries: [entry] };
    expect(makePrompt(entry, 'production-native', pack, { repetition: 1 })).toMatchObject({
      format: 'picture', cue: '', image: 'window', answers: ['janela'],
    });
    expect(makePrompt(entry, 'production-native', pack, { repetition: 2 })).toMatchObject({
      format: 'definition', cue: 'Abertura na parede que deixa entrar luz e ar.', answers: ['janela'],
    });
    expect(makePrompt(entry, 'sentence-listening', pack)).toMatchObject({
      cue: entry.example!.sentence, audio: 'sentence', answers: [entry.example!.translation],
    });
    expect(makePrompt(entry, 'pronunciation', pack, { repetition: 1 })).toMatchObject({
      format: 'shadowing', audio: 'sentence',
    });
    expect(makePrompt(practice.entries[3], 'listening', practice, { spelling: true })).toMatchObject({
      format: 'spelling', choices: expect.arrayContaining(['xícara', 'xicara']),
    });
  });
  it('uses shared sense teaching profiles for independent recall and varied context', () => {
    const entry = { ...practice.entries[0], id: 'cdd-br-coracao-heart', lemma: 'coração', gloss: 'heart',
      accepted: ['coração'], example: { sentence: 'O coração bate.', translation: 'The heart beats.', answer: 'coração' } };
    const pack = { ...practice, entries: [entry] };
    expect(makePrompt(entry, 'production-native', pack, { repetition: 2 }).cue).toBe('Órgão que bombeia o sangue.');
    expect(makePrompt(entry, 'production-native', pack, { repetition: 3 }).format).toBe('situation');
    expect(makePrompt(entry, 'meaning', pack, { scaffold: true, textChoices: true }).choices).toHaveLength(4);
    expect(makePrompt(entry, 'context', pack, { contextVariant: 1 }).contextKind).toBe('additional');
    expect(makePrompt(entry, 'context', pack, { contextVariant: 2 }).cue).not.toBe(makePrompt(entry, 'context', pack, { contextVariant: 1 }).cue);
  });
  it('records self-assessed production independently and never creates objective mastery evidence', async () => {
    const database = newDb();
    await initialize(database);
    const entry = practice.entries[0];
    const sessionId = crypto.randomUUID();
    await database.sessions.put({ id: practice.id, sessionId, packKey: practice.key, type: 'review',
      prompts: [makePrompt(entry, 'sentence-production', practice)], cursor: 0, draft: '', createdAt: FIRST_DAY.toISOString() });
    expect(await submitAnswer(sessionId, 0, 'A minha janela é grande.', FIRST_DAY, database)).toBe(false);
    expect(await submitAnswer(sessionId, 0, 'A minha janela é grande.', FIRST_DAY, database, false, Rating.Good)).toBe(true);
    await advanceSession(sessionId, 0, {}, FIRST_DAY, database);
    const stored = await readStudy(database);
    expect(stored.reviews[0]).toMatchObject({ skill: 'sentence-production', selfAssessed: true, rating: Rating.Good });
    expect(stored.progress[0].delayedRecall).toBe(false);
    const imported = newDb();
    await initialize(imported);
    await restoreBackup(previewBackup(await makeBackup(database)), false, imported);
    expect((await readStudy(imported)).reviews).toEqual(stored.reviews);
  });
});

it('reuses a canonical shared illustration across collections and preserves existing bundle images', () => {
  const entry = { ...practice.entries[0], id: 'cdd-br-coracao-heart', lemma: 'coração', gloss: 'heart', accepted: ['coração'] };
  const shared = makePrompt(entry, 'production-native', { ...practice, entries: [entry] }, { repetition: 1 });
  expect(shared.image).toMatch(/^shared-visual:[a-f0-9]{64}$/);
  expect(makePrompt(entry, 'production-native', { ...practice, id: 'another-pack', entries: [entry] }, { repetition: 1 }).image).toBe(shared.image);
  expect(makePrompt({ ...entry, media: { image: 'approved-bundle-image' } }, 'production-native', practice, { repetition: 1 }).image).toBe('approved-bundle-image');
  expect(makePrompt(entry, 'meaning', { ...practice, entries: [entry] }, { scaffold: true }).imageChoices?.length).toBeGreaterThanOrEqual(3);
});

it('resolves a saved prompt containing a replaced illustration to the current shared visual', () => {
  const previous = 'shared-visual:9288cccfe83ccec144c3f243ef02dfab3faec96473e17e0c7b8e243150beef6a';
  const entry = { ...practice.entries[0], id: 'cdd-br-coracao-heart', lemma: 'coração', gloss: 'heart', accepted: ['coração'] };
  const current = makePrompt(entry, 'production-native', practice, { repetition: 1 }).image!;
  expect(current).not.toBe(previous);
  expect(sharedVisualDigest(previous)).toBe(sharedVisualDigest(current));
});

describe('context-dependent ir senses', () => {
  const target = (id: string, lemma: string, gloss: string, sentence: string, translation: string, answer: string) => ({
    ...practice.entries[0], id, lemma, gloss, pos: 'verb', accepted: [lemma],
    example: { sentence, translation, answer }, media: { word_audio: 'word.mp3', example_audio: 'example.mp3' },
  });
  const movement = target('cdd-br-ir-movement','ir','to go','Quero ir ao mercado.','I want to go to the market.','ir');
  const future = target('cdd-br-ir-future','ir','to be going to','Nós vamos preparar café.','We are going to make coffee.','vamos');
  const directive = target('cdd-br-ir-directive','ir','go ahead; go and; let’s','Vamos montar a mesa.','Let’s set up the table.','Vamos');
  const command = target('cdd-br-ir-directive','vai','go!','Vai com cuidado.','Go carefully.','Vai');
  const exhortation = target('pt-vamos-exhortative','vamos','let’s','Vamos abrir a janela.','Let’s open the window.','Vamos');
  it('distinguishes the same spelling and recording lemma by sentence context', () => {
    const move = makePrompt(movement, 'meaning', practice);
    const plan = makePrompt(future, 'meaning', practice);
    const invitation = makePrompt(directive, 'meaning', practice);
    expect(move.cue).toContain(movement.example.sentence);
    expect(plan.cue).toContain(future.example.sentence);
    expect(invitation.cue).toContain(directive.example.sentence);
    expect(gradeAnswer('go', move.answers)).toBe('correct');
    expect(gradeAnswer('going to', move.answers)).toBe('incorrect');
    expect(gradeAnswer('going to', plan.answers)).toBe('correct');
    expect(gradeAnswer("let's", plan.answers)).toBe('incorrect');
    expect(gradeAnswer("let's", invitation.answers)).toBe('correct');
    expect(gradeAnswer('go', invitation.answers)).toBe('incorrect');
    expect(gradeAnswer('go', makePrompt(command,'meaning',practice).answers)).toBe('correct');
    expect(gradeAnswer("let's", makePrompt(command,'meaning',practice).answers)).toBe('incorrect');
    expect(gradeAnswer('lets', makePrompt(exhortation,'meaning',practice).answers)).toBe('correct');
  });
  it('uses the recorded sentence for contextual listening and the exact missing form for production', () => {
    const heard = makePrompt(future,'listening-meaning',practice);
    expect(heard.audio).toBe('example.mp3');
    expect(heard.cue).toBe(future.example.sentence);
    expect(makePrompt(future,'listening',practice).audio).toBe('word.mp3');
    expect(makePrompt(future,'listening',practice).answers).toEqual(['ir']);
    expect(makePrompt(future,'production-native',practice)).toMatchObject({cue:'Nós ______ preparar café.',answers:['vamos']});
    expect(makePrompt(directive,'production-native',practice)).toMatchObject({cue:'______ montar a mesa.',answers:['Vamos']});
    expect(makePrompt(command,'production-native',practice)).toMatchObject({cue:'______ com cuidado.',answers:['Vai']});
    expect(makePrompt(movement,'production-native',practice).answers).toEqual(['ir']);
  });
});

it('refreshes ambiguous saved ir prompts without losing the review position or unrelated drafts', async () => {
  const database = newDb();
  await initialize(database);
  const ir = { ...practice.entries[0], id: 'cdd-br-ir-future', lemma: 'ir', gloss: 'to be going to',
    pos: 'verb', accepted: ['ir'], example: { sentence: 'Nós vamos preparar café.', translation: 'We are going to make coffee.', answer: 'vamos' },
    media: { word_audio: 'word.mp3', example_audio: 'example.mp3' } };
  const pack = { ...practice, entries: [ir, ...practice.entries] };
  await database.packs.put(pack);
  const old = { entryId: ir.id, skill: 'meaning' as const, locale: 'pt-BR' as const, cue: 'ir', answers: ['to be going to'] };
  const unrelated = makePrompt(practice.entries[0], 'meaning', pack);
  const session = { id: pack.id, sessionId: 'old-session', packKey: pack.key, type: 'review' as const,
    prompts: [unrelated, old, unrelated], cursor: 1, draft: 'go', createdAt: FIRST_DAY.toISOString() };
  await database.sessions.put(session);
  await initialize(database);
  const current = (await readStudy(database)).sessions[0];
  expect(current.cursor).toBe(1);
  expect(current.draft).toBe('');
  expect(current.prompts[1].cue).toContain(ir.example.sentence);
  expect(current.prompts[0]).toEqual(unrelated);
  expect(current.prompts[2]).toEqual(unrelated);
  expect(current.prompts[1].answers).toContain('going to');
});

describe('review snoozing', () => {
  it('records an incorrect answer once when postponing that word after grading', async () => {
    const { skipReview } = await import('./db');
    const database = newDb();
    await initialize(database);
    await database.introductions.bulkPut(practice.entries.slice(0, 3).map(entry => ({
      entryId: entry.id, introducedAt: FIRST_DAY.toISOString(),
    })));
    await startSession(practice.key, 'review', false, FIRST_DAY, database);
    const session = (await database.sessions.toArray())[0];
    await submitAnswer(session.sessionId, 0, 'wrong', FIRST_DAY, database);
    expect(await skipReview(session.sessionId, 0, FIRST_DAY, database)).toBe('advanced');
    expect(await skipReview(session.sessionId, 0, FIRST_DAY, database)).toBe(false);
    const snapshot = await readStudy(database);
    expect(snapshot.reviews).toMatchObject([{ entryId: session.prompts[0].entryId, result: 'incorrect', rating: Rating.Again }]);
    expect(snapshot.sessions[0].feedback).toBeUndefined();
    expect(snapshot.sessions[0].prompts.at(-1)).toEqual(session.prompts[0]);
  });

  it('moves a word behind other cards, defers it without a grade, and lets it be restored', async () => {
    const { skipReview, restoreReviewWord } = await import('./db');
    const database = newDb();
    await initialize(database);
    const entries = practice.entries.slice(0, 3);
    await database.introductions.bulkPut(entries.map(entry => ({ entryId: entry.id, introducedAt: FIRST_DAY.toISOString() })));
    await startSession(practice.key, 'review', false, FIRST_DAY, database);
    const original = (await database.sessions.toArray())[0];
    const word = original.prompts[0].entryId;
    expect(await skipReview(original.sessionId, 0, FIRST_DAY, database)).toBe('advanced');
    let session = (await database.sessions.toArray())[0];
    expect(session.prompts[session.cursor].entryId).not.toBe(word);
    expect(session.prompts.at(-1)?.entryId).toBe(word);
    // Jump to the postponed card to isolate skipping from the review scheduler.
    await database.sessions.put({ ...session, cursor: session.prompts.length - 1 });
    expect(await skipReview(session.sessionId, session.prompts.length - 1, FIRST_DAY, database)).toBe('finished');
    const snoozed = await readStudy(database);
    expect(snoozed.reviews).toHaveLength(0);
    expect(snoozed.progress).toHaveLength(0);
    expect(dailyPlan(practice, snoozed.introductions, [], snoozed.config, FIRST_DAY).due.some(item => item.entry.id === word)).toBe(false);
    const tomorrow = new Date(FIRST_DAY.getTime() + 86400000);
    expect(dailyPlan(practice, snoozed.introductions, [], snoozed.config, tomorrow).due.some(item => item.entry.id === word)).toBe(true);
    await restoreReviewWord(word, database, new Date(FIRST_DAY.getTime() + 1000));
    const restored = await readStudy(database);
    expect(dailyPlan(practice, restored.introductions, [], restored.config, FIRST_DAY).due.some(item => item.entry.id === word)).toBe(true);
  });
});
