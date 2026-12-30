import type {HistoryIndex} from './history-index';
import { dayKey, type Review, type Settings } from './study';

export const defaultActivityGoal = 30;
export const defaultSentenceGoal = 3;
export const sentenceReviewKey = 'sentence-review:';
export const sentenceCompletionKey = "sentence-completion:";
export const dayMs = 86_400_000;
export const calendarDate = (time: number) => new Date(time).toISOString().slice(0, 10);
export const dayTime = (date: string) => Date.parse(`${date}T00:00:00Z`);
export const nextDate = (date: string) => calendarDate(dayTime(date) + dayMs);
export const activityGoalKey = 'activity-goal:';

export function goalOn(settings: Settings, date: string) {
  const effective = Object.keys(settings.activityGoals ?? {}).filter((key) => key <= date).sort().at(-1);
  return effective ? settings.activityGoals![effective] : defaultActivityGoal;
}

// The previous release scheduled changes for tomorrow. Adopt a pending goal on upgrade.
export function activatePendingGoal(settings: Settings, now: Date) {
  const today = dayKey(now, settings.timezone);
  const pending = settings.activityGoals?.[nextDate(today)];
  if (pending === undefined || settings.activityGoals?.[today] === pending) return settings;
  return { ...settings, activityGoals: { ...settings.activityGoals, [today]: pending } };
}

export function activityHistory(reviews: readonly Review[], settings: Settings, now: Date, index?:HistoryIndex) {
  const today = dayKey(now, settings.timezone);
  const days = new Map<string, Review[]>();
  const ids = new Set<string>();
  let first = today;
  for (const review of index?[]:reviews) {
    if (ids.has(review.id)) continue;
    ids.add(review.id);
    const date = dayKey(new Date(review.at), settings.timezone);
    if (date > today) continue;
    first = date < first ? date : first;
    const answers = days.get(date) ?? [];
    answers.push(review);
    days.set(date, answers);
  }
  const counts=new Map<string,number>();
  if(index){
    for(const day of index.days)if(day.count && day.date<=today){
      counts.set(day.date,day.count);
      if(day.date<first) first=day.date;
    }
  }else for(const [date,rows] of days)counts.set(date,rows.length);
  const goals = Object.entries(activatePendingGoal(settings, now).activityGoals ?? {}).sort(([a], [b]) => a.localeCompare(b));
  function goal(date: string) {
    return goals.findLast(([effective]) => effective <= date)?.[1] ?? defaultActivityGoal;
  }
  function count(date: string) { return counts.get(date) ?? 0; }
  function totals(start: string, end: string) {
    let answers = 0, active = 0, completed = 0;
    for (const [date, records] of counts) {
      if (date < start || date >= end) continue;
      answers += records;
      active++;
      if (records >= goal(date)) completed++;
    }
    return { answers, active, completed };
  }
  return { today, first, days, counts, goal, count, totals };
}
export type ActivityHistory = ReturnType<typeof activityHistory>;

export type DailyGoalProgress = { date: string; count: number; goal: number };

// A real crossing on the same calendar day. Changing preferences or opening an old day is not an achievement event.
export function reachedDailyGoal(before: DailyGoalProgress, after: DailyGoalProgress) {
  return before.date === after.date && before.goal === after.goal && before.count < before.goal && after.count >= after.goal;
}

export type Measure = 'Answers' | 'New words' | 'Sentences';

export function calendarHistory(reviews: readonly Review[], introductions: readonly {introducedAt: string}[],
  settings: Settings, now: Date, measure: Measure,index?:HistoryIndex) {
  const base = activityHistory(reviews, settings, now,index);
  const counts = new Map<string, number>();
  let first = base.first;
  function add(at: string, source: Measure) {
    const date = dayKey(new Date(at), settings.timezone);
    if (date > base.today) return;
    if (date < first) first = date;
    if (source === measure) counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  for (const item of introductions) add(item.introducedAt, 'New words');
  for (const at of Object.values(settings.sentenceCompletions ?? {})) add(at, 'Sentences');
  if (measure === 'Answers') for (const [date, records] of base.counts) counts.set(date, records);
  const goal = (date: string) => measure === 'Answers' ? base.goal(date) :
    measure === 'New words' ? settings.dailyNew : settings.dailySentences ?? defaultSentenceGoal;
  function totals(start: string, end: string) {
    let total = 0, active = 0, completed = 0, above = 0;
    for (const [day, value] of counts) {
      if (day < start || day >= end) continue;
      total += value;
      active++;
      const target = goal(day);
      if (target && value >= target) completed++;
      if (target && value > target) above++;
    }
    return { total, active, completed, above };
  }
  return { ...base, first, measure, goal, count: (day: string) => counts.get(day) ?? 0, totals };
}

// Diameters in percent of a calendar column. Leave room between adjacent peaks.
export function bubbleSizes(ratios: number[], offset: number) {
  const sizes = ratios.map(r => r > 0 ? Math.min(121, Math.sqrt(841 + 2050 * r)) : 0);
  for (let i = 0; i < sizes.length; i++) {
    for (const j of [i + 1, i + 7]) {
      if (j >= sizes.length || (j === i + 1 && (i + offset) % 7 === 6)) continue;
      const excess = sizes[i] + sizes[j] - (j === i + 1 ? 196 : 176);
      if (excess > 0) {
        const scale = 1 - excess / (sizes[i] + sizes[j]);
        sizes[i] *= scale;
        sizes[j] *= scale;
      }
    }
  }
  return sizes;
}
