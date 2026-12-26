import { expect, it } from 'vitest';
import { goalAchievements } from './goal-celebration';

const base = {date:'2026-12-26',count:29,goal:30,learned:9,target:10,sentences:2,sentenceGoal:3};
it('celebrates each target, then the second and third completed goals exactly at their crossings', () => {
  const words = {...base,learned:10};
  const two = {...words,count:30};
  const three = {...two,sentences:3};
  expect(goalAchievements(base,words).map(event => event.kind)).toEqual(['words']);
  expect(goalAchievements(words,two).map(event => event.kind)).toEqual(['reviews','double']);
  expect(goalAchievements(two,three).map(event => event.kind)).toEqual(['sentences','triple']);
  expect(goalAchievements(three,{...three,sentences:4})).toEqual([]);
  expect(goalAchievements(base,{...base,sentenceGoal:2})).toEqual([]);
  expect(goalAchievements(base,{...three,date:'2026-12-27'})).toEqual([]);
  expect(goalAchievements({...two,sentenceGoal:0},{...three,sentenceGoal:0})).toEqual([]);
});
