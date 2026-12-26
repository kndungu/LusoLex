import { useMemo, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import type { StudySnapshot } from './db';
import { dayKey } from './study';
import { activityHistory, calendarDate, dayMs, dayTime, nextDate, type ActivityHistory } from './activity';

const fmt = new Intl.NumberFormat('en');
const dateFormatter = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
const fullDate = dateFormatter({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const monthLabel = dateFormatter({ month: 'long', year: 'numeric' });
const shortMonth = dateFormatter({ month: 'short' });
const weekday = dateFormatter({ weekday: 'short' });
const monthStart = (year: number, month: number) => calendarDate(Date.UTC(year, month));
const answerLabel = (n: number) => `${fmt.format(n)} ${n === 1 ? 'answer' : 'answers'}`;

type View = 'month' | 'year' | 'lifetime';

function Ring({ count, goal, children, small = false }: { count: number; goal: number; children?: React.ReactNode; small?: boolean }) {
  const progress = Math.min(100, count / goal * 100);
  return <span className={`activity-ring${small ? ' tiny-ring' : ''}`}>
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <circle className="ring-track" cx="50" cy="50" r="44" />
      {progress > 0 && <circle className="ring-value" cx="50" cy="50" r="44" pathLength="100"
        strokeDasharray={`${progress} 100`} />}
    </svg>
    {children && <span className="ring-label">{children}</span>}
  </span>;
}

function DailyRing({ history, date }: { history: ActivityHistory; date: string }) {
  const count = history.count(date), goal = history.goal(date);
  const today = history.today === date;
  return <section className="activity-hero" aria-label={`${fullDate.format(dayTime(date))}, ${count} of ${goal} answers`}>
    <div className="activity-hero-copy"><span className="hero-kicker">{today ? 'Today’s activity' : fullDate.format(dayTime(date))}</span>
      <h2>{count >= goal ? 'Daily goal met' : today ? `${fmt.format(goal - count)} answers to go` : count ? 'Practice recorded' : 'Rest day'}</h2>
      <p>{today ? 'Every completed answer moves your ring forward.' : `${answerLabel(count)} across your library.`}</p>
    </div>
    <Ring count={count} goal={goal}><strong>{fmt.format(count)}</strong><small>of {fmt.format(goal)} answers</small></Ring>
  </section>;
}

export function TodayActivity({ snapshot, now }: { snapshot: StudySnapshot; now: Date }) {
  const history = useMemo(() => activityHistory(snapshot.reviews, snapshot.config, now), [snapshot.reviews, snapshot.config, now]);
  const dates = Array.from({ length: 7 }, (_, i) => calendarDate(dayTime(history.today) - (6 - i) * dayMs));
  const left = history.goal(history.today) - history.count(history.today);
  return <section className="week-activity" aria-label="Study activity">
    <div className="activity-heading"><h2>Last seven days</h2><a href="#progress" className="activity-link">Full history <ArrowRight size={15}/></a></div>
    <div className="week-days">{dates.map(date => {
      const count = history.count(date);
      const label = fullDate.format(dayTime(date)) + ', ' + answerLabel(count);
      return <div key={date} aria-label={label} title={label} aria-current={date === history.today ? 'date' : undefined}>
        <Ring count={count} goal={history.goal(date)}>{count || '·'}</Ring>
        <small>{weekday.format(dayTime(date))}</small>
      </div>;
    })}</div>
    <h3 className="sr-only">{left > 0 ? fmt.format(left) + ' answers to go' : 'Daily goal met'}</h3>
  </section>;
}

function MonthDays({ history, year, month, mini, selected, onSelect }: {
  history: ActivityHistory; year: number; month: number; mini?: boolean; selected?: string; onSelect?: (date: string) => void;
}) {
  const start = Date.UTC(year, month), end = Date.UTC(year, month + 1);
  const offset = (new Date(start).getUTCDay() + 6) % 7;
  const dates = Array.from({ length: (end - start) / dayMs }, (_, i) => calendarDate(start + i * dayMs));
  return <div className={mini ? 'activity-mini-days' : 'activity-days'}>{!mini && ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <small key={day}>{day}</small>)}
    {Array.from({ length: offset }, (_, i) => <span key={`space-${i}`} />)}
    {dates.map((date, index) => {
      const available = date >= history.first && date <= history.today;
      const count = history.count(date), goal = history.goal(date);
      if (mini) return <span key={date}>{available && <Ring count={count} goal={goal} small />}</span>;
      return <button type="button" className="activity-day" key={date} disabled={!available} aria-pressed={selected === date}
        aria-label={`${fullDate.format(dayTime(date))}, ${available ? `${count} of ${goal} answers${count >= goal ? ', goal met' : ''}` : 'Outside study history'}`}
        aria-current={date === history.today ? 'date' : undefined} onClick={() => onSelect?.(date)}>
        {available ? <Ring count={count} goal={goal}>{index + 1}</Ring> : <span className="activity-no-date">{index + 1}</span>}
      </button>;
    })}</div>;
}

function Totals({ history, start, end }: { history: ActivityHistory; start: string; end: string }) {
  const { answers, active, completed } = history.totals(start, end);
  return <p className="activity-summary muted">{answerLabel(answers)} · {fmt.format(active)} active days · {fmt.format(completed)} goals met</p>;
}

function DayWords({ history, date, snapshot }: { history: ActivityHistory; date: string; snapshot: StudySnapshot }) {
  const reviews = history.days.get(date) ?? [];
  const entries = new Map([...snapshot.releases, ...snapshot.packs].flatMap(pack => pack.entries.map(entry => [entry.id, entry] as const)));
  const words = new Map<string, number>();
  for (const review of reviews) words.set(review.entryId, (words.get(review.entryId) ?? 0) + 1);
  const known = [...words].flatMap(([id, count]) => entries.has(id) ? [{ entry: entries.get(id)!, count }] : []);
  return <div className="activity-day-detail" aria-live="polite">
    <div className="activity-heading"><strong>{fullDate.format(dayTime(date))}</strong><span>{answerLabel(reviews.length)} · {snapshot.introductions.filter(item => dayKey(new Date(item.introducedAt), snapshot.config.timezone) === date).length} new words</span></div>
    {words.size > 0 ? <details key={date}><summary>{fmt.format(words.size)} {words.size === 1 ? 'word' : 'words'} practised <ChevronRight size={16} /></summary>
      <ul>{known.map(({ entry, count }) => <li key={entry.id}><span><b lang="pt">{entry.lemma}</b> <small>{entry.gloss}</small></span><small>{answerLabel(count)}</small></li>)}</ul>
      {known.length < words.size && <p className="muted small">{words.size - known.length} more in collections that aren’t downloaded.</p>}
    </details> : <p className="muted small">No answers recorded.</p>}
  </div>;
}

export function ActivityCalendar({ snapshot, now }: { snapshot: StudySnapshot; now: Date }) {
  const history = useMemo(() => activityHistory(snapshot.reviews, snapshot.config, now), [snapshot.reviews, snapshot.config, now]);
  const [view, setView] = useState<View>('lifetime');
  const [selection, setSelection] = useState(history.today);
  const selected = Math.min(dayTime(history.today), Math.max(dayTime(history.first), dayTime(selection)));
  const date = calendarDate(selected), year = new Date(selected).getUTCFullYear(), month = new Date(selected).getUTCMonth();
  const start = view === 'year' ? monthStart(year, 0) : monthStart(year, month);
  const end = view === 'year' ? monthStart(year + 1, 0) : monthStart(year, month + 1);
  function shift(amount: number) {
    setSelection(view === 'year' ? monthStart(year + amount, 0) : monthStart(year, month + amount));
  }
  function selectYear(value: number) { setSelection(monthStart(value, 0)); setView('year'); }
  function selectMonth(value: number) { setSelection(monthStart(year, value)); setView('month'); }
  const years = Array.from({ length: Number(history.today.slice(0, 4)) - Number(history.first.slice(0, 4)) + 1 }, (_, i) => Number(history.today.slice(0, 4)) - i);
  const yearly = years.map(y => ({ year: y, months: Array.from({ length: 12 }, (_, m) => history.totals(monthStart(y, m), monthStart(y, m + 1)).answers) }));
  const max = Math.max(1, ...yearly.flatMap(item => item.months));
  return <section className="activity-history" aria-labelledby="activity-title">
    <div className="activity-heading activity-tabs-row"><h2 id="activity-title">Study activity</h2>
      <div className="activity-tabs" role="group" aria-label="Activity period">{(['month', 'year', 'lifetime'] as const).map(period => <button key={period}
        type="button" aria-pressed={period === view} onClick={() => setView(period)}>{period[0].toUpperCase() + period.slice(1)}</button>)}</div>
    </div>
    {view !== 'lifetime' && <div className={view === 'month' ? 'activity-month-layout' : ''}>
      {view === 'month' && <DailyRing history={history} date={date} />}
      <div className="panel section-panel activity-calendar">
        <div className="activity-heading"><h3>{view === 'year' ? year : monthLabel.format(selected)}</h3><div className="activity-arrows">
          <button type="button" className="button subtle compact" disabled={start <= history.first} aria-label="Previous period" onClick={() => shift(-1)}><ChevronLeft size={20} /></button>
          <button type="button" className="button subtle compact" disabled={end > history.today} aria-label="Next period" onClick={() => shift(1)}><ChevronRight size={20} /></button>
        </div></div><Totals history={history} start={start} end={end} />
        {view === 'month' ? <><MonthDays history={history} year={year} month={month} selected={date} onSelect={setSelection} />
          <DayWords history={history} date={date} snapshot={snapshot} /></> : <div className="activity-months">{Array.from({ length: 12 }, (_, m) => {
          const a = monthStart(year, m), b = monthStart(year, m + 1), total = history.totals(a, b).answers;
          return <button type="button" key={m} className="activity-mini-month" disabled={a > history.today || b <= history.first} onClick={() => selectMonth(m)}
            aria-label={`${monthLabel.format(dayTime(a))}, ${answerLabel(total)}`}><span className="activity-heading"><b>{shortMonth.format(dayTime(a))}</b><small>{fmt.format(total)}</small></span>
            <MonthDays history={history} year={year} month={m} mini /></button>;
        })}</div>}
        <div className="activity-legend">{[[0, 'Rest day'], [18, 'In progress'], [30, 'Goal met']].map(([n, label]) => <span key={label}><Ring count={Number(n)} goal={30} small />{label}</span>)}</div>
      </div>
    </div>}
    {view === 'lifetime' && <div className="panel section-panel activity-lifetime">
      <h3 className="activity-lifetime-total">{answerLabel(history.totals(history.first, nextDate(history.today)).answers)}</h3>
      <p className="muted small">{history.days.size ? `Since ${dateFormatter({ dateStyle: 'medium' }).format(dayTime(history.first))}` : 'Your study history starts with your first answer.'}</p>
      {history.days.size > 0 && <Totals history={history} start={history.first} end={nextDate(history.today)} />}
      {history.days.size > 0 && yearly.map(({ year: y, months }) => <section key={y} className="activity-year">
        <div className="activity-heading"><h3>{y}</h3><button type="button" className="button subtle compact" onClick={() => selectYear(y)}>View calendar <ArrowRight size={15} /></button></div>
        {yearly.length > 1 && <Totals history={history} start={monthStart(y, 0)} end={monthStart(y + 1, 0)} />}
        <div className="activity-year-bars">{months.map((count, m) => {
          const a = monthStart(y, m), b = monthStart(y, m + 1), available = a <= history.today && b > history.first;
          return <button type="button" key={m} disabled={!available} aria-label={`${monthLabel.format(dayTime(a))}, ${answerLabel(count)}`} onClick={() => { setSelection(a); setView('month'); }}>
            <span className={`activity-bar${available ? '' : ' unavailable-bar'}`}><span style={{ height: `${count / max * 100}%` }} /></span><small>{shortMonth.format(dayTime(a))}</small></button>;
        })}</div>
      </section>)}
    </div>}
  </section>;
}
