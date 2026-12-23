import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Check } from 'lucide-react';
import type { StudyDatabase } from './db';
import { activityHistory, dayMs, type DailyGoalProgress, reachedDailyGoal } from './activity';
import { defaultSettings } from './study';
import { isTuitionMarker } from './tuition';

// Only the dates near the current day are needed, even for an account across the date line.
async function readDailyGoal(database: StudyDatabase, now: Date): Promise<DailyGoalProgress> {
  return database.transaction('r', database.settings, database.reviews, async () => {
    const settings = (await database.settings.get('settings'))?.value ?? defaultSettings;
    const reviews = await database.reviews.where('at').between(
      new Date(now.getTime() - 2 * dayMs).toISOString(), new Date(now.getTime() + dayMs).toISOString(), true, true,
    ).toArray();
    const history = activityHistory(reviews.filter(review => !isTuitionMarker(review)), settings, now);
    return { date: history.today, goal: history.goal(history.today), count: history.count(history.today) };
  });
}

export function useGoalCelebration(database: StudyDatabase) {
  const [achievement, setAchievement] = useState<DailyGoalProgress>();
  const celebrated = useRef<string | undefined>(undefined);
  const storageKey = `lusolex.goal-celebrated:${database.name}`;
  useEffect(() => {
    if (!achievement) return;
    const timeout = window.setTimeout(() => setAchievement(undefined), 4200);
    return () => window.clearTimeout(timeout);
  }, [achievement]);

  async function celebrateReview(action: () => Promise<void>) {
    // Celebration is optional UI feedback. A storage error here must never prevent an answer from being saved.
    const before = await readDailyGoal(database, new Date()).catch(() => undefined);
    await action();
    if (!before) return;
    const after = await readDailyGoal(database, new Date()).catch(() => undefined);
    if (!after || !reachedDailyGoal(before, after) || celebrated.current === after.date) return;
    try {
      if (localStorage.getItem(storageKey) === after.date) return;
      localStorage.setItem(storageKey, after.date);
    } catch { /* The in-memory guard still prevents replay in this session. */ }
    celebrated.current = after.date;
    setAchievement(after);
  }
  return { achievement, celebrateReview };
}

const colors = ['#89f4c5', '#16c9a7', '#ff8b79', '#ffc993', '#d2f9e9'];
const particles = Array.from({ length: 64 }, (_, index) => {
  const side = index % 2 === 0 ? -1 : 1;
  return {
    '--x': `${side * (12 + (index * 37 % 45))}vw`,
    '--fall': `${32 + (index * 29 % 40)}vh`,
    '--turn': `${side * (280 + index * 47 % 650)}deg`,
    '--drift': `${side * (8 + index * 13 % 34)}vw`,
    '--delay': `${(index % 8) * 55}ms`,
    '--duration': `${1700 + index * 83 % 1000}ms`,
    '--color': colors[index % colors.length],
    '--size': `${5 + index % 5}px`,
  } as CSSProperties;
});

export function GoalCelebration({ achievement }: { achievement?: DailyGoalProgress }) {
  return <div className="goal-celebration-live" aria-live="polite" aria-atomic="true">
    {achievement && <div className="goal-celebration" key={achievement.date}>
      <div className="goal-confetti" aria-hidden="true">{particles.map((style, index) => <i key={index} style={style} />)}</div>
      <div className="goal-celebration-banner">
        <span className="goal-celebration-ring" aria-hidden="true"><Check size={26} strokeWidth={3} /></span>
        <div><strong>Daily goal achieved!</strong><p>{new Intl.NumberFormat('en').format(achievement.goal)} answers · Muito bem!</p></div>
      </div>
    </div>}
  </div>;
}
