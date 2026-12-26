import { expect, it } from 'vitest';
import type { Entry } from './pack';
import { automaticSourcePicks, buildSourceSelection, countSourcePicks, hashSource, importSource, materializeSourcePack,
  pendingSourceMeaning, pendingSourcePick, proposeSourceCards, refreshSourceSelection, SOURCE_CARD_LIMIT } from './source-pack';
import { availableSkills, cardId, dailyPlan, defaultSettings, isStudyReady, makePrompt } from './study';

const ready: Entry = { id: 'canonical-banco-bench', lemma:'banco', gloss:'bench', pos:'noun',
  locale:'pt-BR', register:'standard', forms:['bancos'], accepted:['bench'],
  example:{ sentence:'Sentei no banco.', answer:'banco', translation:'I sat on the bench.' },
  pronunciation:{ ipa:'ˈbɐ̃ku', evidence:'Test fixture', status:'verified', convention:'phonemic' },
  media:{ no_image_reason:'Test fixture', word_audio:'test-word', example_audio:'test-example' },
};

it('preserves subtitle timestamps and imports text from lyrics and poems in source order', () => {
  const song = importSource('song', 'Uma linha\r\n\r\nOutra linha');
  expect(song.segments.map(item => item.location)).toEqual([{type:'line',number:1},{type:'line',number:3}]);
  const subtitles = importSource('subtitles', 'WEBVTT\n\n00:01.125 --> 00:03.500\n<i>Um verso</i>\n\n00:05.000 --> 00:07.250\nOutro verso');
  expect(subtitles.segments[0]).toEqual({ text:'Um verso', location:{type:'time',start:1125,end:3500} });
  expect(subtitles.segments[1].location).toEqual({type:'time',start:5000,end:7250});
  expect(() => importSource('subtitles','00:33.500 --> 00:03.500\nTempo inválido')).toThrow('invalid time');
});

it('keeps ambiguous forms tied to their specific source contexts and recognizes shared expressions', () => {
  const source = importSource('poem', 'Sentei num banco.\nFui ao banco de repente.');
  const bank = { ...ready, id:'canonical-banco-finance', gloss:'bank' };
  const expression = { ...ready, id:'canonical-de-repente', lemma:'de repente', forms:[], gloss:'suddenly' };
  const items = proposeSourceCards(source, [ready, bank, expression].map((entry) => ({ entry, packKey:'fixture@1.0.0' })), 'pt-BR');
  const banks = items.filter(({ word }) => word === 'banco');
  expect(banks.map(({ anchors }) => anchors[0].segment)).toEqual([0, 1]);
  expect(banks[0].senses.map(({ entry }) => entry.id)).toEqual([ready.id, bank.id]);
  expect(items.find(({ word }) => word === 'de repente')?.senses[0].entry.id).toBe(expression.id);
});

it('retains the canonical progress key, verifies source anchors, and queues only complete cards', async () => {
  const source = importSource('song', 'Banco luzinha.');
  const sourceId = await hashSource(source);
  const collectionId = 'source-' + '1'.repeat(64);
  const release = { collection_id:collectionId, pack_key:collectionId+'@1.0.0',
    title:'Song', locale:'pt-BR' as const, source_id:sourceId, entry_count:2, current_release:true };
  const items = [
    { sense:{kind:'canonical' as const,id:ready.id,packKey:'fixture@1.0.0'},anchors:[{segment:0,start:0,end:5}] },
    { sense:{kind:'draft' as const,id:'draft-'+'2'.repeat(64),word:'luzinha',meaning:'little light'},
      anchors:[{segment:0,start:6,end:13}] },
  ];
  const pack = await materializeSourcePack(release, source, items, (_key,id) => id === ready.id ? ready : undefined);
  expect(cardId(pack.entries[0].id,'meaning')).toBe(cardId(ready.id,'meaning'));
  expect(pack.entries.map(entry => isStudyReady(entry,pack))).toEqual([true,false]);
  expect(dailyPlan(pack,[],[],defaultSettings,new Date()).next.map(entry => entry.id)).toEqual([ready.id]);
  await expect(materializeSourcePack(release, source, [items[0],{...items[1],anchors:[{segment:0,start:0,end:80}]}], () => ready))
    .rejects.toThrow('source reference');
});

it('automatically saves clear matches and groups unresolved words without guessing their meanings', async () => {
  const source = importSource('song', 'Banco luzinha.\nLuzinha fotógrafo.');
  const bank = { ...ready, id: 'canonical-banco-finance', gloss: 'bank' };
  const photographer = { ...ready, id: 'canonical-fotografo', lemma: 'fotógrafo', forms: [], gloss: 'photographer' };
  const rows = proposeSourceCards(source, [ready, bank, photographer].map((entry) => ({ entry, packKey: 'fixture@1.0.0' })), 'pt-BR')
    .map((row, index) => ({ ...row, key: String(index) }));
  const { picks } = automaticSourcePicks(rows);
  expect(countSourcePicks(rows, picks)).toBe(3);
  expect(rows.filter(({ word }) => word.toLowerCase() === 'luzinha').every(({ key }) => picks[key].id === pendingSourcePick)).toBe(true);
  const cards = await buildSourceSelection(source, rows, picks, 'pt-BR');
  expect(cards).toMatchObject([
    { sense: { kind: 'draft', word: 'Banco', meaning: pendingSourceMeaning } },
    { sense: { kind: 'draft', word: 'luzinha', meaning: pendingSourceMeaning }, anchors: [{ segment: 0 }, { segment: 1 }] },
    { sense: { kind: 'canonical', id: photographer.id } },
  ]);
});

it('keeps canonical matches when the source has more candidates than a pack can hold', () => {
  const rows = Array.from({ length: SOURCE_CARD_LIMIT + 1 }, (_, index) => ({
    key: String(index), word: 'fixture' + index, anchors: [{ segment: index, start: 0, end: 9 }],
    senses: index === SOURCE_CARD_LIMIT ? [{ entry: ready, packKey: 'fixture@1.0.0' }] : [],
  }));
  const { picks, omitted } = automaticSourcePicks(rows);
  expect(countSourcePicks(rows, picks)).toBe(SOURCE_CARD_LIMIT);
  expect(omitted).toBe(1);
  expect(picks[String(SOURCE_CARD_LIMIT)].id).toBe(ready.id);
});

it('refreshes an older PT-PT pack but defers study until its dialect recording is complete', async () => {
  const document = importSource('song', 'O banco da praça. Uma palavra incerta.');
  const sourceId = await hashSource(document);
  const id = 'source-' + 'a'.repeat(64);
  const prior = await buildSourceSelection(document,
    [{ key: 'banco', word: 'banco', senses: [], anchors: [{ segment: 0, start: 2, end: 7 }] }],
    { banco: { id: pendingSourcePick } }, 'pt-PT');
  const lexicon = [{ entry: ready, packKey: 'fixture@2.0.0' }];
  const refreshed = await refreshSourceSelection({ document, cards: prior }, lexicon, 'pt-PT');
  const release = { collection_id: id, pack_key: id + '@1.0.1', title: 'Poem', locale: 'pt-PT' as const,
    source_id: sourceId, entry_count: refreshed.length, current_release: true };
  const pack = await materializeSourcePack(release, document, refreshed, (_key, sense) => sense === ready.id ? ready : undefined);
  expect(pack.id).toBe(id);
  expect(dailyPlan(pack, [], [], defaultSettings, new Date()).next.map((entry) => entry.id)).toEqual([]);
  expect(availableSkills(pack.entries[0], false, true)).toEqual(['meaning', 'context', 'production-native', 'sentence-production']);
  expect(makePrompt(pack.entries[0], 'context', pack)).toMatchObject({
    entryId: ready.id, locale: 'pt-PT', cue: 'O ______ da praça. Uma palavra incerta.', answers: ['banco'],
  });
  expect(await refreshSourceSelection({ document, cards: refreshed }, lexicon, 'pt-PT')).toEqual(refreshed);
});

it('keeps European recordings on their own review track without changing a shared meaning ID', async () => {
  const document = { ...importSource('song', 'Banco.'), cover: 'vitoria-sc' as const };
  const id = 'source-' + 'b'.repeat(64);
  const release = { collection_id: id, pack_key: id + '@1.0.2', title: 'Song', locale: 'pt-PT' as const,
    source_id: await hashSource(document), entry_count: 1, current_release: true };
  const pack = await materializeSourcePack(release, document, [{
    sense: { kind: 'canonical', id: ready.id, packKey: 'fixture@1.0.0', identityLocale: 'pt-BR' },
    anchors: [{ segment: 0, start: 0, end: 5 }],
  }], () => ({ ...ready, locale: 'pt-PT' }));
  const updated = await materializeSourcePack({ ...release, cover: 'sporting-chant' }, document, [{
    sense: { kind: 'canonical', id: ready.id, packKey: 'fixture@1.0.0', identityLocale: 'pt-BR' },
    anchors: [{ segment: 0, start: 0, end: 5 }],
  }], () => ({ ...ready, locale: 'pt-PT' }));
  expect(updated.cover).toBe('sporting-chant');
  expect(updated.key).toBe(pack.key);
  expect(updated.manifestHash).toBe(pack.manifestHash);
  const entry = pack.entries[0];
  expect(pack.cover).toBe('vitoria-sc');
  expect(entry.locale).toBe('pt-BR');
  expect(cardId(entry.id, 'meaning')).toBe(cardId(ready.id, 'meaning'));
  expect(availableSkills(entry, false, true, pack.sourceAudioLocales?.[entry.id]))
    .toEqual(['meaning', 'listening-pt-PT', 'context', 'listening-meaning-pt-PT', 'production-native', 'sentence-listening-pt-PT', 'pronunciation-pt-PT', 'sentence-production']);
  const spoken = makePrompt(entry, 'listening-pt-PT', pack);
  expect(spoken).toMatchObject({ locale: 'pt-PT', audio: ready.media.word_audio });
  expect(cardId(entry.id, spoken.skill as 'listening-pt-PT')).not.toBe(cardId(ready.id, 'listening'));
});

it('keeps curated example sentences out of extraction and preserves selected anchors and pinned releases', async () => {
  const document = importSource('text', 'Vi um banco no jardim.');
  const lexicon = [{entry:ready,packKey:'shared@1.0.0'}];
  const cards = [{sense:{kind:'canonical' as const,id:ready.id,packKey:'original@1.0.0'},anchors:[{segment:0,start:6,end:11}]}];
  for (const metadata of [{vocabularyMode:'curated' as const}, {extractor:'Original vocabulary study examples · fixture'}, {cover:'vitoria-sc' as const}]) {
    const source = {...document,...metadata};
    expect(proposeSourceCards(source,lexicon,'pt-PT')).toEqual([]);
    expect(await refreshSourceSelection({document:source,cards},lexicon,'pt-PT')).toEqual(cards);
  }
  expect(proposeSourceCards(document,lexicon,'pt-PT').length).toBeGreaterThan(1);
});

it('keeps both editions of the common dictionary readable and separates glossary entries from study-ready media', async () => {
  const {portugueseCore,portugueseCoreKey,isCoreRelease} = await import('./portuguese-core');
  expect(isCoreRelease('portuguese-core@1.0.0')).toBe(true);
  expect(isCoreRelease(portugueseCoreKey)).toBe(true);
  expect(isCoreRelease('unknown@1.0.0')).toBe(false);
  expect(new Set(portugueseCore.map(e => e.id)).size).toBe(portugueseCore.length);
  const lexicon = portugueseCore.map(entry => ({entry,packKey:portugueseCoreKey,general:true}));
  const candidates = proposeSourceCards(importSource('text','Caminhámos jardins chaves soluções percebi alunos'),lexicon,'pt-PT');
  expect(candidates.map(c=>c.senses[0]?.entry.lemma)).toEqual(['caminhar','jardim','chave','solução','perceber','aluno']);
  expect(candidates.some(c=>isStudyReady(c.senses[0].entry,{kind:'source'}))).toBe(false);
});
