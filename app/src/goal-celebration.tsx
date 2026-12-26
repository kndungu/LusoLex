import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowRight, BookOpen, Check, Headphones, RotateCcw, Sparkles, Trophy } from 'lucide-react';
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

const themes = {
  words: { title: 'New word goal reached!', label: 'New words', unit: 'words learned', subtitle: 'A little more Portuguese, a whole new world.', greeting: 'Muito bem!', Icon: BookOpen },
  reviews: { title: 'Daily goal achieved!', label: 'Daily reviews', unit: 'answers practised', subtitle: 'Every recall makes your Portuguese stronger.', greeting: 'Parabéns!', Icon: RotateCcw },
  sentences: { title: 'Sentence goal reached!', label: 'Sentence practice', unit: 'sentences built', subtitle: 'Words are becoming real conversations.', greeting: 'Excelente!', Icon: Headphones },
  double: { title: 'Two goals complete!', label: 'Double achievement', unit: 'daily goals', subtitle: 'One more and your whole day is complete.', greeting: 'Fantástico!', Icon: Sparkles },
  triple: { title: 'Perfect study day!', label: 'All three goals', unit: 'daily goals', subtitle: 'Words, reviews, and sentences. You did it all!', greeting: 'Incrível!', Icon: Trophy },
};

const palette = ['#7df6bf', '#ffd566', '#ff789a', '#76c7ff', '#e7acff', '#fff4ce'];

function celebrationParticles(count: number, finale: boolean) {
  return Array.from({ length: count }, (_, index) => {
    const side = index % 2 === 0;
    const spread = (index * 37 % 97) / 97;
    const flight = (index * 53 % 89) / 89;
    const wave = finale && index >= count / 2;
    return {
      '--origin': side ? '3%' : '97%',
      '--dx': (side ? 1 : -1) * (18 + 82 * spread) + 'vw',
      '--rise': -(38 + 75 * flight) + 'vh',
      '--fall': (18 + 35 * flight) + 'vh',
      '--delay': (wave ? 650 : 0) + index % 12 * 33 + 'ms',
      '--duration': 2400 + index % 9 * 135 + 'ms',
      '--spin': (side ? 1 : -1) * (360 + index % 7 * 125) + 'deg',
      '--piece': palette[index % palette.length],
      '--size': 5 + index % 6 + 'px',
    } as CSSProperties;
  });
}

function AnimatedCount({ value, goal, combined }: { value: number; goal: number; combined: boolean }) {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const duration = combined ? 1450 : 1050;
    let frame = 0;
    function tick(now: number) {
      const elapsed = Math.min(1, (now - start) / duration);
      setShown(Math.floor(value * (1 - (1 - elapsed) ** 2)));
      if (elapsed < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, combined]);
  return <strong aria-label={value + ' of ' + goal}><span aria-hidden="true">{shown}<small>/{goal}</small></span></strong>;
}

export function GoalCelebration({ achievement, onDismiss }: { achievement?: Achievement; onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element || !achievement) return;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, [achievement]);
  if (!achievement) return null;
  const theme = themes[achievement.kind];
  const { Icon } = theme;
  const combined = achievement.kind === "double" || achievement.kind === "triple";
  const finale = achievement.kind === "triple";
  const particles = celebrationParticles(finale ? 132 : combined ? 90 : 68, finale);
  return <dialog ref={dialog} className="achievement-screen" data-kind={achievement.kind}
    aria-labelledby="achievement-title" onCancel={event => {event.preventDefault();onDismiss();}}>
    <section className="achievement-content" key={achievement.date + achievement.kind}>
      <div className="achievement-background" aria-hidden="true"><div className="achievement-rays"/><div className="achievement-halo"/></div>
      <div className="achievement-burst" aria-hidden="true">{particles.map((style,index) => <i style={style} key={index}/>)}</div>
      <div className="achievement-label"><Icon size={18}/>{theme.label}</div>
      <div className="achievement-orbit">
        <div className="achievement-impact" aria-hidden="true"><i/><i/></div>
        {combined ? <div className="achievement-three-rings" aria-label={achievement.count + ' of 3 goals complete'}>
          {(['words','reviews','sentences'] as const).map((kind,index) => {
            const complete = achievement.completed?.includes(kind);
            const GoalIcon = themes[kind].Icon;
            return <div key={kind} className="achievement-mini" data-goal={kind} data-complete={complete}
              style={{'--ring-delay': (index * 230) + 'ms'} as CSSProperties}>
              <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43" className="achievement-track"/>
                <circle cx="50" cy="50" r="43" pathLength="100" className="achievement-mini-fill"/></svg>
              <GoalIcon size={28}/><small>{themes[kind].label}</small>
            </div>;
          })}
          <div className="achievement-combined-count"><AnimatedCount value={achievement.count} goal={3} combined/><span>daily goals complete</span></div>
        </div> : <>
          <svg className="achievement-ring" viewBox="0 0 240 240" aria-hidden="true">
            <circle className="achievement-outer" cx="120" cy="120" r="115"/>
            <circle className="achievement-track" cx="120" cy="120" r="99"/>
            <circle className="achievement-fill" cx="120" cy="120" r="99" pathLength="100"/>
          </svg>
          <div className="achievement-number"><span className="achievement-check"><Check size={26} strokeWidth={3}/></span><AnimatedCount value={achievement.count} goal={achievement.goal} combined={false}/><span>{theme.unit}</span></div>
        </>}
      </div>
      <div className="achievement-copy"><p lang="pt">{theme.greeting}</p><h1 id="achievement-title">{theme.title}</h1><p>{theme.subtitle}</p></div>
      <button className="achievement-continue" onClick={onDismiss} autoFocus>Keep going <ArrowRight size={20}/></button>
    </section>
  </dialog>;
}
