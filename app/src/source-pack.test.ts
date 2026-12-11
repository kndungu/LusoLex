import { expect, it } from 'vitest';
import type { Entry } from './pack';
import { hashSource, importSource, materializeSourcePack, proposeSourceCards } from './source-pack';
import { cardId, dailyPlan, defaultSettings, isStudyReady } from './study';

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
