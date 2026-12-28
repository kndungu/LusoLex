import { expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { calendarHistory, bubbleSizes, activityHistory, goalOn, reachedDailyGoal } from './activity';
import { defaultSettings, type Review } from './study';

it('counts all completed answers once, across years and timezone boundaries, using the goal effective that day', () => {
  const settings = { ...defaultSettings, timezone: 'Europe/Lisbon', activityGoals: { '2025-03-30': 2, '2026-01-01': 4 } };
  const review = (id: string, at: string): Review => ({ id, at, entryId: 'demo-janela', skill: 'meaning', sessionId: 'fixture', answer: '', result: 'incorrect', rating: Rating.Again, retention: .9 });
  const old = review('old', '2024-12-31T12:00:00Z');
  const history = activityHistory([old, old, review('a', '2025-03-30T23:15:00Z'), review('b', '2025-03-31T12:00:00Z'), review('new', '2026-01-01T10:00:00Z'), review('future', '2026-01-02T10:00:00Z')], settings, new Date('2026-01-01T12:00:00Z'));
  expect(history.first).toBe('2024-12-31');
  expect(history.count('2025-03-30')).toBe(0);
  expect(history.count('2025-03-31')).toBe(2);
  expect(history.totals('2024-01-01', '2026-01-02')).toEqual({ answers: 4, active: 3, completed: 1 });
  expect(goalOn(settings, '2024-12-31')).toBe(30);
  expect(history.goal('2025-03-31')).toBe(2);
  expect(history.goal('2026-01-01')).toBe(4);
});

it('activates a previously scheduled goal immediately while preserving earlier goals', () => {
  const settings = { ...defaultSettings, timezone: 'Europe/Lisbon', activityGoals: { '2026-03-15': 40, '2026-03-21': 100 } };
  const history = activityHistory([], settings, new Date('2026-03-20T12:00:00Z'));
  expect(history.goal('2026-03-19')).toBe(40);
  expect(history.goal('2026-03-20')).toBe(100);
  expect(history.goal('2026-03-21')).toBe(100);
});


it('celebrates only a same-day crossing of the saved answer goal', () => {
  const before = { date: '2026-03-20', count: 99, goal: 100 };
  expect(reachedDailyGoal(before, { ...before, count: 100 })).toBe(true);
  expect(reachedDailyGoal({ ...before, count: 100 }, { ...before, count: 101 })).toBe(false);
  expect(reachedDailyGoal(before, { ...before, goal: 90 })).toBe(false);
  expect(reachedDailyGoal(before, { ...before, date: '2026-03-21', count: 100 })).toBe(false);
});

it('includes sentence-only dates and counts introductions in the learner timezone with disabled goals', () => {
  const config = {...defaultSettings, timezone:'Europe/Lisbon', dailyNew:0, dailySentences:1,
    sentenceCompletions:{a:'2026-06-01T23:30:00Z',b:'2026-06-02T10:00:00Z'}};
  const items = [{introducedAt:'2026-06-03T23:30:00Z'}];
  const now = new Date('2026-06-05T12:00:00Z');
  const sentences = calendarHistory([],items,config,now,'Sentences');
  expect(sentences.first).toBe('2026-06-02');
  expect(sentences.totals('2026-06-02','2026-06-03')).toEqual({total:2,active:1,completed:1,above:1});
  const words = calendarHistory([],items,config,now,'New words');
  expect(words.count('2026-06-04')).toBe(1);
  expect(words.totals('2026-06-01','2026-06-06')).toEqual({total:1,active:1,completed:0,above:0});
});

it('grows beyond goal and separates adjacent peak days', () => {
  const [rest,small,goal,extra] = bubbleSizes([0,.1,1,2],0);
  expect(rest).toBe(0);
  expect(small).toBeLessThan(goal);
  expect(extra).toBeGreaterThan(goal);
  const sizes = bubbleSizes(Array(31).fill(10),1);
  expect(sizes[0]+sizes[7]).toBeLessThanOrEqual(176);
});
