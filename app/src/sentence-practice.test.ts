import { expect, it } from 'vitest';
import { sentenceWords, scrambledIndices, firstMismatch, reorderBlocks } from './sentence-practice';
import { sentenceCards, sentenceIdentity, sentenceQueue, sentenceRating } from './sentence-schedule';
import { defaultSettings, schedule, type Review } from './study';
import { Rating } from 'ts-fsrs';
it('preserves Portuguese accents and grades repeated tokens by text', () => {
  const words = sentenceWords('Vou à rua e à loja.');
  expect(words).toEqual(['vou','à','rua','e','à','loja']);
  expect(firstMismatch(words, [0,4,2,3,1,5])).toBe(-1);
  expect(firstMismatch(words,[0,2,1])).toBe(1);
  expect(scrambledIndices(words,42)).toEqual(scrambledIndices(words,42));
  expect(new Set(scrambledIndices(words,42)).size).toBe(words.length);
  expect(sentenceWords('Diz-me, então.')).toEqual([]);
});


it('uses the same FSRS intervals as vocabulary while keeping the histories separate', () => {
  const at = new Date('2026-12-27T09:00:00Z');
  for (const [misses,help,rating] of [[0,false,Rating.Good],[0,true,Rating.Hard],[1,false,Rating.Again]] as const) {
    expect(sentenceRating(misses,help)).toBe(rating);
    const card = sentenceCards({a:{sentenceId:'s',at:at.toISOString(),rating,retention:.9}}).get('s');
    expect(card?.due).toEqual(schedule('word','meaning',undefined,misses ? 'incorrect' : 'correct',rating,at,.9).card.due);
  }
});

it('prioritises due, difficult and recent sentences, deduplicates packs and respects future dates', async () => {
  const now = new Date('2026-12-27T09:00:00Z');
  const ago = new Date(now.getTime()-86400000).toISOString();
  const ids = ['old','new','weak','due','future','weak'];
  const candidates = ids.map(id=>({sentenceId:id,entry:{id}}));
  const config = {...defaultSettings,sentenceReviews:{
    one:{sentenceId:'due',at:ago,rating:Rating.Again as const,retention:.9},
    two:{sentenceId:'future',at:now.toISOString(),rating:Rating.Good as const,retention:.9},
  }};
  const introductions = ids.map(entryId=>({entryId,introducedAt:entryId==='new'?now.toISOString():ago}));
  const reviews = [{entryId:'weak',skill:'listening',at:ago,result:'incorrect'} as Review];
  const plan = sentenceQueue(candidates,{config,introductions,reviews},now);
  expect(plan.available.map(item=>item.sentenceId)).toEqual(['due','weak','new','old']);
  expect(plan.nextDue!.getTime()).toBeGreaterThan(now.getTime());
  const words = sentenceWords('Vou à rua e à loja.');
  expect(await sentenceIdentity('pt-BR',words)).toEqual(await sentenceIdentity('pt-BR',sentenceWords('Vou à rua e à loja!')));
  expect(await sentenceIdentity('pt-PT',words)).not.toEqual(await sentenceIdentity('pt-BR',words));
});


it('moves individual blocks without losing repeated words or rebuilding the answer', () => {
  const placed = [0, 3, 2, 1, 4];
  expect(reorderBlocks(placed, 1, 3)).toEqual([0, 1, 3, 2, 4]);
  expect(reorderBlocks(placed, 3, 2, true)).toEqual([0, 2, 3, 1, 4]);
  expect(reorderBlocks(placed, 4, 4)).toBe(placed);
  expect(reorderBlocks(placed, 2)).toEqual([0, 3, 1, 4, 2]);
  expect(reorderBlocks([0, 2], 1, 2)).toEqual([0, 1, 2]);
  expect(placed).toEqual([0, 3, 2, 1, 4]);
});
