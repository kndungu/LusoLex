import { useRef, useState } from 'react';
export { GoalCelebration } from './festival';
import type { StudyDatabase } from './db';
import { dayMs } from './activity';
import { dailyTotals } from './progress-model';
import { defaultSettings } from './study';
import { isTuitionMarker } from './tuition';

// Only the dates near the current day are needed, even for an account across the date line.
async function readDailyGoal(database: StudyDatabase, now: Date) {
  return database.transaction('r', database.settings, database.reviews, database.introductions, async () => {
    const settings = (await database.settings.get('settings'))?.value ?? defaultSettings;
    const reviews = await database.reviews.where('at').between(
      new Date(now.getTime() - 2 * dayMs).toISOString(), new Date(now.getTime() + dayMs).toISOString(), true, true,
    ).toArray();
    const introductions = await database.introductions.where('introducedAt')
      .above(new Date(now.getTime() - 2 * dayMs).toISOString()).toArray();
    return dailyTotals({ reviews: reviews.filter(review => !isTuitionMarker(review)), introductions, config: settings }, now);
  });
}

export type Achievement = {
  kind: 'words' | 'reviews' | 'sentences' | 'double' | 'triple';
  date: string;
  count: number;
  goal: number;
  completed?: DailyKind[];
};

type DailyKind = 'words' | 'reviews' | 'sentences';
type Totals = ReturnType<typeof dailyTotals>;

function dailyGoals(totals: Totals) {
  return [
    {kind:'words' as const, count:totals.learned, goal:totals.target},
    {kind:'reviews' as const, count:totals.count, goal:totals.goal},
    {kind:'sentences' as const, count:totals.sentences, goal:totals.sentenceGoal},
  ];
}

export function goalAchievements(before: Totals, after: Totals): Achievement[] {
  if (before.date !== after.date) return [];
  const previous = dailyGoals(before);
  const current = dailyGoals(after);
  const events: Achievement[] = current.filter((item,index) => item.goal > 0 && previous[index].goal === item.goal
    && previous[index].count < item.goal && item.count >= item.goal).map(item => ({...item,date:after.date}));
  if (!events.length) return [];
  const complete = (item: typeof current[number]) => item.goal > 0 && item.count >= item.goal;
  const completed = current.filter(complete).map(item => item.kind);
  const previousCount = previous.filter(complete).length;
  for (const threshold of [2,3]) {
    if (previousCount < threshold && completed.length >= threshold) {
      events.push({kind:threshold === 2 ? 'double' : 'triple',date:after.date,count:threshold,goal:3,completed});
    }
  }
  return events;
}

export function useGoalCelebration(database: StudyDatabase) {
  const [queue, setQueue] = useState<Achievement[]>([]);
  const celebrated = useRef(new Set<string>());
  function add(event: Achievement) {
    const key = event.date + ':' + event.kind;
    if (celebrated.current.has(key)) return;
    const storageKey = 'lusolex.celebration:' + database.name + ':' + event.kind;
    try {
      if (localStorage.getItem(storageKey) === event.date) return;
      localStorage.setItem(storageKey, event.date);
    } catch { /* The in-memory guard remains available. */ }
    celebrated.current.add(key);
    setQueue(previous => [...previous, event]);
  }
  async function celebrateReview(action: () => Promise<void>) {
    const before = await readDailyGoal(database, new Date()).catch(() => undefined);
    await action();
    if (!before) return;
    const after = await readDailyGoal(database, new Date()).catch(() => undefined);
    if (!after) return;
    for (const event of goalAchievements(before, after)) add(event);
  }
  return { achievement: queue[0], celebrateReview, dismiss: () => setQueue(previous => previous.slice(1)) };
}
