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

export function activityHistory(reviews: readonly Review[], settings: Settings, now: Date) {
  const today = dayKey(now, settings.timezone);
  const days = new Map<string, Review[]>();
  const ids = new Set<string>();
  let first = today;
  for (const review of reviews) {
    if (ids.has(review.id)) continue;
    ids.add(review.id);
    const date = dayKey(new Date(review.at), settings.timezone);
    if (date > today) continue;
    first = date < first ? date : first;
    const answers = days.get(date) ?? [];
    answers.push(review);
    days.set(date, answers);
  }
  const goals = Object.entries(activatePendingGoal(settings, now).activityGoals ?? {}).sort(([a], [b]) => a.localeCompare(b));
  function goal(date: string) {
    return goals.findLast(([effective]) => effective <= date)?.[1] ?? defaultActivityGoal;
  }
  function count(date: string) { return days.get(date)?.length ?? 0; }
  function totals(start: string, end: string) {
    let answers = 0, active = 0, completed = 0;
    for (const [date, records] of days) {
      if (date < start || date >= end) continue;
      answers += records.length;
      active++;
      if (records.length >= goal(date)) completed++;
    }
    return { answers, active, completed };
  }
  return { today, first, days, goal, count, totals };
}
export type ActivityHistory = ReturnType<typeof activityHistory>;

export type DailyGoalProgress = { date: string; count: number; goal: number };

// A real crossing on the same calendar day. Changing preferences or opening an old day is not an achievement event.
export function reachedDailyGoal(before: DailyGoalProgress, after: DailyGoalProgress) {
  return before.date === after.date && before.goal === after.goal && before.count < before.goal && after.count >= after.goal;
}
