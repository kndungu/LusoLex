import { expect, it } from 'vitest';
import { practice } from './practice';
import { breakdown, dailyTotals, nextStep, occurrences, packCrossing } from './progress-model';
import { defaultSettings, type Review } from './study';

it('counts canonical meanings once and keeps learning and established disjoint', () => {
  const vocabulary = {startedIds: new Set(['a','b','retired']), established: new Set(['a'])};
  expect(breakdown(['a','a','b','c'],vocabulary)).toEqual({studied:2, established:1, learning:1, unseen:1,total:3});
  expect(breakdown(['a','b','c','d'],vocabulary).studied).toBe(2);
  expect(vocabulary.startedIds.size).toBe(3);
  expect(breakdown([],vocabulary).total).toBe(0);
});

it('counts repeated source anchors and requires all mapped meanings for each film group', () => {
  const entries = practice.entries.slice(0,2).map((entry,i) => ({...entry,frequency:i ? 1 : 9}));
  const studied = new Set([entries[0].id]);
  expect(occurrences({...practice,kind:'source', entries},studied)).toEqual({total:10,studied:9});
  expect(occurrences({...practice,kind:'complete',coverage:[
    {segment_ms:0,count:5,entry_ids:[]}, {segment_ms:0,count:2,entry_ids:[entries[0].id]},
    {segment_ms:0,count:4,entry_ids:entries.map(e=>e.id)}]},studied)).toEqual({total:6,studied:2});
  expect(occurrences(practice,studied).total).toBe(0);
});

it('keeps new words separate from answers across local midnight and deduplicates replayed answers', () => {
  const now = new Date('2026-07-01T23:10:00Z');
  const config = {...defaultSettings,timezone:'Europe/Lisbon',dailyNew:0,activityGoals:{'2026-07-02':100}};
  const review = {id:'one',at:now.toISOString()} as Review;
  const introductions = [{entryId:'a',introducedAt:'2026-07-01T22:59:00Z'}, {entryId:'b',introducedAt:review.at}];
  expect(dailyTotals({reviews:[review,review],config,introductions},now)).toEqual({date:'2026-07-02',count:1,goal:100,target:0,learned:1,sentenceGoal:3,sentences:0});
});

it('only crosses a threshold on the way up, including tiny packs and large vocabularies', () => {
  expect([0,99,100,250,500,1000,2000,5000,10000,15000].map(nextStep)).toEqual([100,100,250,500,1000,2000,5000,10000,15000,20000]);
  expect([1,2,3,4].map(n=>packCrossing(n-1,n,4))).toEqual([25,50,75,100]);
  expect(packCrossing(0,1,1)).toBe(100);
  expect(packCrossing(1,1,4)).toBeUndefined();
  expect(packCrossing(0,0,0)).toBeUndefined();
});
