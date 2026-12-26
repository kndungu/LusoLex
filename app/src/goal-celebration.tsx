import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Check } from 'lucide-react';
import type { StudyDatabase, StudySnapshot } from './db';
import { dayMs, type DailyGoalProgress, reachedDailyGoal } from './activity';
import { dailyTotals, nextStep, packCrossing, studiedIds } from './progress-model';
import type { Pack } from './pack';
import { defaultSettings } from './study';
import { isTuitionMarker } from './tuition';

// Only the dates near the current day are needed, even for an account across the date line.
async function readDailyGoal(database: StudyDatabase, now: Date, pack?: Pack, progress: StudySnapshot['progress'] = []) {
  return database.transaction('r', database.settings, database.reviews, database.introductions, async () => {
    const settings = (await database.settings.get('settings'))?.value ?? defaultSettings;
    const reviews = await database.reviews.where('at').between(
      new Date(now.getTime() - 2 * dayMs).toISOString(), new Date(now.getTime() + dayMs).toISOString(), true, true,
    ).toArray();
    const introductions = pack ? await database.introductions.toArray() : await database.introductions.where('introducedAt')
      .above(new Date(now.getTime() - 2 * dayMs).toISOString()).toArray();
    const ids = studiedIds(introductions, progress);
    return { ...dailyTotals({ reviews: reviews.filter(review => !isTuitionMarker(review)), introductions, config: settings }, now),
      lifetime: ids.size, studied: pack?.entries.filter(entry => ids.has(entry.id)).length ?? 0 };
  });
}

type Achievement = DailyGoalProgress & { title: string; detail: string };
export function useGoalCelebration(database: StudyDatabase) {
  const [achievement, setAchievement] = useState<Achievement>();
  const celebrated = useRef<string | undefined>(undefined);
  const storageKey = `lusolex.goal-celebrated:${database.name}`;
  useEffect(() => {
    if (!achievement) return;
    const timeout = window.setTimeout(() => setAchievement(undefined), 4200);
    return () => window.clearTimeout(timeout);
  }, [achievement]);

  async function celebrateReview(action: () => Promise<void>, pack?: Pack, progress?: StudySnapshot['progress']) {
    // Celebration is optional UI feedback. A storage error here must never prevent an answer from being saved.
    const before = await readDailyGoal(database, new Date(), pack, pack ? progress : undefined).catch(() => undefined);
    await action();
    if (!before) return;
    const after = await readDailyGoal(database, new Date(), pack, pack ? progress : undefined).catch(() => undefined);
    if (!after || before.date !== after.date) return;
    const answers = reachedDailyGoal(before, after);
    const words = before.target === after.target && before.learned < after.target && after.learned >= after.target;
    const both = after.target > 0 && after.learned >= after.target && after.count >= after.goal;
    const step = pack && packCrossing(before.studied, after.studied, pack.entries.length);
    const milestone = pack && nextStep(before.lifetime) <= after.lifetime;
    const messages: string[] = [];
    if (answers || words) {
      const key = after.date + (both ? '-both' : answers ? '-answers' : '-words');
      let replay = celebrated.current === key;
      try {
        const saved = storageKey + (both ? '-both' : answers ? '' : '-words');
        replay ||= localStorage.getItem(saved) === after.date;
        localStorage.setItem(saved, after.date);
      } catch { /* The in-memory guard remains available. */ }
      if (!replay) {
        celebrated.current = key;
        messages.push(both ? 'Both daily goals reached!' : answers ? 'Daily goal achieved!' : 'New word goal reached!');
      }
    }
    if (milestone) messages.push(after.lifetime.toLocaleString('en') + ' meanings studied!');
    if (step) messages.push(step === 100 ? 'Every meaning studied in ' + pack!.title + '!' : step + '% studied · ' + pack!.title);
    if (!messages.length) return;
    const title = messages.shift()!;
    setAchievement({ ...after, title, detail: messages.join(' · ') || (answers ? after.goal + ' answers · Muito bem!' : 'Muito bem!') });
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

export function GoalCelebration({ achievement }: { achievement?: Achievement }) {
  return <div className="goal-celebration-live" aria-live="polite" aria-atomic="true">
    {achievement && <div className="goal-celebration" key={achievement.date + achievement.title}>
      <div className="goal-confetti" aria-hidden="true">{particles.map((style, index) => <i key={index} style={style} />)}</div>
      <div className="goal-celebration-banner">
        <span className="goal-celebration-ring" aria-hidden="true"><Check size={26} strokeWidth={3} /></span>
        <div><strong>{achievement.title}</strong><p>{achievement.detail}</p></div>
      </div>
    </div>}
  </div>;
}
