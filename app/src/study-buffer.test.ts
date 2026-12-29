import { expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { studyBuffer } from './study-buffer';
import { practice } from './practice';
import { defaultSettings, isStudyReady, schedule } from './study';
import type { StudySnapshot } from './db';
import type { Pack, Entry } from './pack';
import { enrichSharedPack, sharedAudioDigest } from './shared-cards';
const now = new Date('2026-03-20T12:00:00Z');
const complete: Entry = { ...practice.entries[0], id:'buffer-complete', pronunciation:{ipa:'ʒaˈnɛla',convention:'phonemic',evidence:'Fixture',status:'verified'},media:{word_audio:'word',example_audio:'example',no_image_reason:'Original written example'} };
const incomplete: Entry = {...complete,id:'buffer-missing',media:{...complete.media,example_audio:undefined}};
const source: Pack = {...practice,id:'source',kind:'source',key:'source@1.0.0',entries:[complete,incomplete]};
it('counts only complete unstudied senses, deduplicates packs and ranks upcoming review repairs first',()=>{
  const fresh = {...incomplete,id:'buffer-fresh'};
  const focus = {...source,entries:[complete,incomplete,fresh]};
  const other = {...source,id:'other',key:'other@1.0.0',entries:[complete]};
  const snapshot:StudySnapshot = {packs:[focus,other],releases:[focus,other],config:{...defaultSettings,timezone:'UTC'},introductions:[{entryId:incomplete.id,introducedAt:'2026-03-19T12:00:00Z'}],progress:[schedule(incomplete.id,'meaning',undefined,'incorrect',Rating.Again,new Date('2026-03-19T12:00:00Z'),.9)],sessions:[],reviews:[],cloudState:undefined};
  expect(isStudyReady(incomplete,source)).toBe(false);
  expect(isStudyReady(complete,source)).toBe(true);
  const buffer=studyBuffer(snapshot,focus,now);
  expect(buffer).toMatchObject({ready:1,focusReady:1,target:30,shortfall:29,repairCount:1});
  expect(buffer.candidates.map(item=>[item.id,item.priority])).toEqual([[incomplete.id,'review'],[fresh.id,'buffer']]);
});
it('automatically adds matching cleared media while keeping source membership and withholding other dialects',()=>{
  const entry:Entry={...practice.entries[0],id:'cdd-br-de-affiliation',lemma:'de',gloss:'of; belonging or related to',pos:'preposition',example:undefined,media:{}};
  const pack:Pack={...source,kind:'preview',entries:[entry]};
  const hydrated=enrichSharedPack(pack);
  expect(hydrated.key).toBe(pack.key);
  expect(hydrated.entries[0].id).toBe(entry.id);
  expect(sharedAudioDigest(hydrated.entries[0].media.word_audio)).toMatch(/^[a-f0-9]{64}$/);
  expect(isStudyReady(hydrated.entries[0],hydrated)).toBe(true);
  expect(enrichSharedPack({...pack,kind:'source',locale:'pt-PT'}).entries[0].media.word_audio).toBeUndefined();
});

it('offers only complete, distinct words to fill today’s gap and keeps the selected pack intact',async()=>{
  const {globalDailyPlan} = await import('./study');
  const focus = {...source, entries:[complete]};
  const addition = {...complete,id:'addition'};
  const other = {...source,id:'other',entries:[complete,incomplete,addition]};
  const packs = [focus,practice,other];
  const settings = {...defaultSettings,dailyNew:2,timezone:'UTC'};
  const introduced = [{entryId:complete.id,introducedAt:now.toISOString()}];
  const plan = globalDailyPlan(packs,focus,[],[],settings,now);
  expect(plan.next).toEqual([complete]);
  expect(plan.alternative).toEqual({pack:other,entries:[addition]});
  const after = globalDailyPlan(packs,focus,introduced,[],settings,now);
  expect(after.next).toEqual([]);
  expect(after.alternative?.entries).toEqual([addition]);
  expect(globalDailyPlan(packs,focus,introduced,[],{...settings,dailyNew:1},now).alternative).toBeUndefined();
  expect(globalDailyPlan([focus,practice],focus,introduced,[],settings,now).alternative).toBeUndefined();
  expect(globalDailyPlan(packs,undefined,[],[],settings,now).alternative).toBeUndefined();
});

it('makes a standalone cleared pronunciation accessible before the remaining card material is complete',async()=>{
  const {releases,pronunciationFor}=await import('./pronunciations');
  const recording=releases.find(row=>row.kind==='word' && row.path.includes('/window-'));
  expect(recording).toBeDefined();
  if (!recording) return;
  const entry:Entry={...practice.entries[0],id:recording.sense,lemma:recording.text,locale:recording.locale,example:undefined,pronunciation:undefined,media:{}};
  const pack:Pack={...source,kind:'preview',locale:recording.locale,entries:[entry]};
  const hydrated=enrichSharedPack(pack);
  expect(hydrated.entries[0].media.word_audio).toBe('shared-audio:'+pronunciationFor(recording)?.sha256);
  expect(isStudyReady(hydrated.entries[0],hydrated)).toBe(false);
});

it('supplements a source word with an original example without overriding an existing example or locale', async () => {
  const {default: examples} = await import('../../media/original-examples.json', {with:{type:'json'}});
  const {default: cards} = await import('../../media/shared-complete-cards.json', {with:{type:'json'}});
  const [key, teaching] = Object.entries(examples.entries).find(([key]) => !(key in cards.entries))!;
  const id = key.split(':')[0];
  const entry: Entry = {...practice.entries[0],id,lemma:teaching.lemma,locale:'pt-BR',example:undefined,pronunciation:undefined,media:{}};
  const pack: Pack = {...source,kind:'source',locale:'pt-BR',entries:[entry]};
  const enriched = enrichSharedPack(pack);
  expect(enriched.entries[0].example).toEqual(teaching.example);
  const { pronunciationFor } = await import('./pronunciations');
  const audio = pronunciationFor({sense:id,locale:'pt-BR',kind:'example',text:teaching.example.sentence});
  expect(audio?.timings?.length).toBeGreaterThan(0);
  expect(sharedAudioDigest(enriched.entries[0].media.example_audio)).toEqual(audio?.sha256);
  expect(isStudyReady(enriched.entries[0],enriched)).toBe(false);
  expect(enrichSharedPack({...pack,locale:'pt-PT'}).entries[0].example).toBeUndefined();
  const existing = practice.entries[0].example!;
  expect(enrichSharedPack({...pack,entries:[{...entry,example:existing}]}).entries[0].example).toEqual(existing);
});


it('retains the installed example when a completed shared card has a different sentence', () => {
  const entry: Entry = {...practice.entries[0],id:'cdd-br-rapaz-address',lemma:'rapaz',locale:'pt-BR',
    example:{sentence:'O rapaz chegou cedo.',translation:'The young man arrived early.',answer:'rapaz'},media:{}};
  const pack: Pack = {...source, entries:[entry]};
  const hydrated = enrichSharedPack(pack).entries[0];
  expect(hydrated.example).toEqual(entry.example);
  expect(hydrated.media.example_audio).toBeUndefined();
  expect(hydrated.media.word_audio).toBeDefined();
});
