import { useMemo, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import type { StudySnapshot } from './db';
import { dayKey } from './study';
import { activityHistory, calendarDate, dayMs, dayTime, nextDate, calendarHistory, bubbleSizes, type Measure } from './activity';

const fmt = new Intl.NumberFormat('en');
const dateFormatter = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
const fullDate = dateFormatter({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const monthLabel = dateFormatter({ month: 'long', year: 'numeric' });
const shortMonth = dateFormatter({ month: 'short' });
const weekday = dateFormatter({ weekday: 'short' });
const monthStart = (year: number, month: number) => calendarDate(Date.UTC(year, month));
type ActivityHistory = ReturnType<typeof calendarHistory>;
const measures: Measure[] = ['Answers','New words','Sentences'];
const quantity = (n: number, measure: Measure) => fmt.format(n) + ' ' + measure.toLowerCase().replace(/s$/, n === 1 ? '' : 's');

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

export function TodayActivity({ snapshot, now }: { snapshot: StudySnapshot; now: Date }) {
  const history = useMemo(() => activityHistory(snapshot.reviews, snapshot.config, now,snapshot.history), [snapshot.reviews, snapshot.config, now]);
  const dates = Array.from({ length: 7 }, (_, i) => calendarDate(dayTime(history.today) - (6 - i) * dayMs));
  const left = history.goal(history.today) - history.count(history.today);
  return <section className="week-activity" aria-label="Study activity">
    <div className="activity-heading"><h2>Last seven days</h2><a href="#progress" className="activity-link">Full history <ArrowRight size={15}/></a></div>
    <div className="week-days">{dates.map(date => {
      const count = history.count(date);
      const label = fullDate.format(dayTime(date)) + ', ' + quantity(count,'Answers');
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
  const ratios = dates.map(date => history.count(date) / (history.goal(date) || (history.measure === 'New words' ? 10 : 3)));
  const sizes = bubbleSizes(ratios, offset);
  return <div className={mini ? 'activity-mini-days' : 'activity-days'}>
    {Array.from({ length: offset }, (_, i) => <span key={i} />)}
    {dates.map((date, index) => {
      const available = date >= history.first && date <= history.today;
      const count = history.count(date), goal = history.goal(date);
      const intensity = Math.min(100, 24 + 76 * Math.sqrt(ratios[index] / 6.5));
      const dot = count > 0 && <i aria-hidden="true" style={{width: sizes[index]+'%', backgroundColor:
        'color-mix(in srgb, var(--study-dot) '+intensity+'%, var(--paper))'}}/>;
      if (mini) return <span key={date}>{dot}</span>;
      const label = goal ? count+' of '+goal+' '+history.measure.toLowerCase() : quantity(count,history.measure);
      return <button type="button" className="activity-day" key={date} disabled={!available} aria-pressed={selected === date}
        aria-label={fullDate.format(dayTime(date))+', '+(available ? label : 'Outside study history')}
        aria-current={date === history.today ? 'date' : undefined} onClick={() => onSelect?.(date)}>
        {dot}<span className={intensity >= 74 ? 'peak-dot' : intensity >= 63 ? 'strong-dot' : ''}>{index+1}</span>
      </button>;
    })}
    {!mini && ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day => <small key={day}>{day}</small>)}
  </div>;
}

function Totals({ history, start, end }: { history: ActivityHistory; start: string; end: string }) {
  const { total, active, completed, above } = history.totals(start, end);
  return <p className="activity-summary muted">{quantity(total,history.measure)} · {active} active {active === 1 ? 'day' : 'days'}
    {!!history.goal(start) && <> · {completed} goals met · {above} above goal</>}</p>;
}

function DayWords({ history, date, snapshot }: { history: ActivityHistory; date: string; snapshot: StudySnapshot }) {
  const reviews = history.days.get(date) ?? [];
  const entries = new Map([...snapshot.releases, ...snapshot.packs].flatMap(pack => pack.entries.map(entry => [entry.id, entry] as const)));
  const words = new Map(snapshot.history?.days.find(day=>day.date===date)?.words);
  for (const review of reviews) words.set(review.entryId, (words.get(review.entryId) ?? 0) + 1);
  const known = [...words].flatMap(([id, count]) => entries.has(id) ? [{ entry: entries.get(id)!, count }] : []);
  const n = history.count(date), goal = history.goal(date);
  return <div className="activity-day-detail" aria-live="polite">
    <div className="daily-result"><div><strong>{fullDate.format(dayTime(date))}</strong>
      <small>{goal ? fmt.format(n)+' of '+quantity(goal,history.measure) : quantity(n,history.measure)}</small></div>
      {goal > 0 ? <div><b>{n > goal ? '+'+fmt.format(n-goal) : n === goal ? 'Goal met' : (goal-n)+(date === history.today ? ' to go' : ' short')}</b>
        <small>{Math.round(n/goal*100)}% of {history.measure === 'Answers' ? 'daily' : 'current'} goal</small></div> : <small>Goal off</small>}</div>
    {history.measure === 'Answers' && words.size > 0 && <details key={date}><summary>{fmt.format(words.size)} {words.size === 1 ? 'word' : 'words'} practised <ChevronRight size={16} /></summary>
      <ul>{known.map(({ entry, count }) => <li key={entry.id}><span><b lang="pt">{entry.lemma}</b> <small>{entry.gloss}</small></span><small>{quantity(count,'Answers')}</small></li>)}</ul>
      {known.length < words.size && <p className="muted small">{words.size - known.length} more in collections that aren’t downloaded.</p>}
    </details>}
  </div>;
}

export function ActivityCalendar({ snapshot, now }: { snapshot: StudySnapshot; now: Date }) {
  const [measure,setMeasure] = useState<Measure>('Answers');
  const history = useMemo(() => calendarHistory(snapshot.reviews,snapshot.introductions,snapshot.config,now,measure,snapshot.history),
    [snapshot.reviews,snapshot.introductions,snapshot.config,now,measure]);
  const answerLabel = (n: number) => quantity(n,measure);
  const picker = <div className="measure-picker" role="group" aria-label="Study measure">{measures.map(m =>
    <button type="button" key={m} aria-pressed={measure === m} onClick={() => setMeasure(m)}>{m}</button>)}</div>;
  const [view, setView] = useState<View>('month');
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
  const lifetime = history.totals(history.first,nextDate(history.today)).total;
  const years = Array.from({ length: Number(history.today.slice(0, 4)) - Number(history.first.slice(0, 4)) + 1 }, (_, i) => Number(history.today.slice(0, 4)) - i);
  const yearly = view !== 'lifetime' ? [] : years.map(y => ({ year: y, months: Array.from({ length: 12 }, (_, m) => history.totals(monthStart(y, m), monthStart(y, m + 1)).total) }));
  const max = Math.max(1, ...yearly.flatMap(item => item.months));
  return <section className="activity-history" aria-labelledby="activity-title">
    <div className="activity-heading activity-tabs-row"><h2 id="activity-title">Study activity</h2>
      <div className="activity-tabs" role="group" aria-label="Activity period">{(['month', 'year', 'lifetime'] as const).map(period => <button key={period}
        type="button" aria-pressed={period === view} onClick={() => setView(period)}>{period[0].toUpperCase() + period.slice(1)}</button>)}</div>
    </div>
    {view !== 'month' && picker}
    {view !== 'lifetime' && <div className={view === 'month' ? 'monthly-study' : ''}>
      <div className="panel section-panel activity-calendar">
        <div className="period-nav">
          <button type="button" className="button subtle compact" disabled={start <= history.first} aria-label="Previous period" onClick={() => shift(-1)}><ChevronLeft size={20} /></button>
          <div><h3>{view === 'year' ? year : monthLabel.format(selected)}</h3>
          <span>{answerLabel(history.totals(start,end).total)}</span></div>
          <button type="button" className="button subtle compact" disabled={end > history.today} aria-label="Next period" onClick={() => shift(1)}><ChevronRight size={20} /></button>
        </div>
        {view === 'month' ? <><MonthDays history={history} year={year} month={month} selected={date} onSelect={setSelection} />
          {picker}<DayWords history={history} date={date} snapshot={snapshot} /></> : <div className="activity-months">{Array.from({ length: 12 }, (_, m) => {
          const a = monthStart(year, m), b = monthStart(year, m + 1), total = history.totals(a, b).total;
          return <button type="button" key={m} className="activity-mini-month" disabled={a > history.today || b <= history.first} onClick={() => selectMonth(m)}
            aria-label={`${monthLabel.format(dayTime(a))}, ${answerLabel(total)}`}><span className="activity-heading"><b>{shortMonth.format(dayTime(a))}</b><small>{fmt.format(total)}</small></span>
            <MonthDays history={history} year={year} month={m} mini /></button>;
        })}</div>}
        <Totals history={history} start={start} end={end} />
      </div>
    </div>}
    {view === 'lifetime' && <div className="panel section-panel activity-lifetime">
      <h3 className="activity-lifetime-total">{answerLabel(lifetime)}</h3>
      <p className="muted small">{lifetime ? `Since ${dateFormatter({ dateStyle: 'medium' }).format(dayTime(history.first))}` : 'No '+measure.toLowerCase()+' recorded yet.'}</p>
      {lifetime > 0 && <Totals history={history} start={history.first} end={nextDate(history.today)} />}
      {lifetime > 0 && yearly.map(({ year: y, months }) => <section key={y} className="activity-year">
        <div className="activity-heading"><h3>{y}</h3><button type="button" className="button subtle compact" onClick={() => selectYear(y)}>View calendar <ArrowRight size={15} /></button></div>
        {yearly.length > 1 && <Totals history={history} start={monthStart(y, 0)} end={monthStart(y + 1, 0)} />}
        <div className="lifetime-months">{months.map((count, m) => {
          const a = monthStart(y, m), b = monthStart(y, m + 1), available = a <= history.today && b > history.first;
          // A single scale across years keeps the same monthly total visually comparable.
          const scale = Math.sqrt(count / max);
          return <button type="button" key={m} disabled={!available} aria-label={`${monthLabel.format(dayTime(a))}, ${answerLabel(count)}`} onClick={() => { setSelection(a); setView('month'); }}>
            <span className="month-volume">{count > 0 && <i aria-hidden="true" style={{
              width: (24 + 74 * scale) + '%', backgroundColor: `color-mix(in srgb, var(--study-dot) ${30 + 70 * scale}%, var(--paper))`
            }}/>}</span>
            <small>{shortMonth.format(dayTime(a))}</small>
            <strong>{available ? fmt.format(count) : '–'}</strong>
          </button>;
        })}</div>
      </section>)}
    </div>}
  </section>;
}
