import { useMemo, useState } from 'react';
import { ArrowDown, ArrowRight, BookOpenText, Check, ChevronDown, RotateCcw } from 'lucide-react';
import type { StudySnapshot } from './db';
import type { Entry, Pack } from './pack';
import { summarizeProgress } from './progress-summary';
import { SourceExplorer } from './source-authoring';
import { PackCrest } from './pack-cover';
import { coverage, skillLabels } from './study';
import { TodayPlanCards } from './today-plan-cards';

const number = new Intl.NumberFormat('en');
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });
const weekday = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' });
const dateLabel = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
const answersLabel = (count: number) => `${number.format(count)} ${count === 1 ? 'answer' : 'answers'}`;
const packStatuses = [
  ['recalled', 'Recalled now'], ['learning', 'In practice'], ['ready', 'Ready to start'], ['preparing', 'In preparation'],
] as const;
type PackStatus = typeof packStatuses[number][0];
type PackProgress = ReturnType<typeof summarizeProgress>['packs'][number];

function WordList({ id, label, entries, pack, total = entries.length }: {
  id: string; label: string; entries: Entry[]; pack?: Pack; total?: number;
}) {
  const [limit, setLimit] = useState(20);
  return <section className="progress-word-list" id={id} aria-label={label}>
    <h4>{label}</h4>
    {entries.length ? <ul>
      {entries.slice(0, limit).map((entry) => {
        const source = pack?.sourceContexts?.[entry.id];
        return <li key={entry.id}>
          <strong lang={source ? pack?.locale : entry.locale}>{source
            ? source.text.slice(source.start, source.end) : entry.lemma}</strong>
          <span>{entry.gloss}</span>
        </li>;
      })}
    </ul> : <p className="muted small">{total ? 'Download the relevant packs to see these meanings.' : 'No meanings here yet.'}</p>}
    {entries.length > 0 && total > entries.length && <p className="muted small">
      {number.format(total - entries.length)} more in packs that aren’t downloaded.
    </p>}
    {entries.length > limit && <button type="button" className="button subtle compact" onClick={() => setLimit(limit + 20)}>
      Show more words
    </button>}
  </section>;
}

function timestamp(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function ProgressPage({ active, snapshot, now, practiceAudio, busy, onPractice, onBrowse, onReview }: {
  active?: Pack; snapshot: StudySnapshot; now: Date; practiceAudio: boolean; busy: boolean;
  onPractice: (pack: Pack, intent: 'learn' | 'review') => void;
  onBrowse: (pack: Pack) => void;
  onReview: () => void;
}) {
  const summary = useMemo(() => summarizeProgress(snapshot, now, practiceAudio), [snapshot, now, practiceAudio]);
  const [expanded, setExpanded] = useState<string>();
  const [packWords, setPackWords] = useState<PackStatus>();
  const [libraryWords, setLibraryWords] = useState<'started' | 'recalled'>();
  const activeProgress = summary.packs.find(({ pack }) => pack.id === active?.id);
  const packs = [...summary.packs].sort((a, b) => Number(b.pack.id === active?.id) - Number(a.pack.id === active?.id)
    || a.pack.title.localeCompare(b.pack.title));
  const maxAnswers = Math.max(1, ...summary.days.map(({ answers }) => answers));
  const totalAnswers = summary.days.reduce((total, { answers }) => total + answers, 0);

  const allWords = useMemo(() => {
    const entries = new Map<string, Entry>();
    const currentPacks = [...snapshot.packs].sort((a, b) => Number(a.kind !== 'source') - Number(b.kind !== 'source'));
    for (const pack of [...snapshot.releases, ...currentPacks]) {
      for (const entry of pack.entries) entries.set(entry.id, entry);
    }
    return [...entries.values()].sort((a, b) => a.lemma.localeCompare(b.lemma, 'pt'));
  }, [snapshot.releases, snapshot.packs]);

  function action({ pack, due, next }: PackProgress) {
    const saved = snapshot.sessions.some(({ id }) => id === pack.id);
    if (!saved && !due && !next) return null;
    return <button className="button primary compact" type="button" disabled={busy}
      onClick={() => onPractice(pack, due ? 'review' : 'learn')}>
      {saved ? 'Resume lesson' : due ? 'Review due words' : 'Start learning'} <ArrowRight size={16} aria-hidden="true" />
    </button>;
  }

  return <div className="learner-progress">
    {activeProgress && <section className="panel progress-active" aria-labelledby="progress-active-title">
      <div className="progress-active-heading">
        <div className="pack-progress-title">
          <PackCrest pack={activeProgress.pack} size={48} />
          <div><p className="small muted">Current focus</p><h2 id="progress-active-title">{activeProgress.pack.title}</h2></div>
        </div>
        {action(activeProgress)}
      </div>
      <TodayPlanCards key={activeProgress.pack.key} pack={activeProgress.pack} plan={activeProgress.plan} />
      <p className="progress-buffer"><strong>{number.format(activeProgress.ready)} {activeProgress.ready === 1 ? 'card' : 'cards'} ready to start</strong>
        {activeProgress.ready > 0 && (snapshot.config.dailyNew
          ? ` · ${number.format(snapshot.config.dailyNew)} new per day · ${bufferLabel(activeProgress.ready, snapshot.config.dailyNew)}`
          : ' · New cards are paused in Settings')}
      </p>
    </section>}

    <section aria-labelledby="portuguese-progress">
      <div className="section-heading"><h2 id="portuguese-progress">Your Portuguese</h2></div>
      <div className="metrics progress-metrics">
        {([
          { id: 'started', label: 'Meanings started', value: summary.started, detail: 'Across all your packs', Icon: BookOpenText },
          { id: 'recalled', label: 'Recalled now', value: summary.recall.size, detail: 'Based on spaced review', Icon: Check },
        ] as const).map(({ id, label, value, detail, Icon }) => <button key={id} type="button" className="panel metric progress-metric"
          aria-expanded={libraryWords === id} aria-controls={libraryWords === id ? 'progress-library-words' : undefined}
          onClick={() => setLibraryWords(libraryWords === id ? undefined : id)}>
          <span className="metric-label"><Icon size={18} aria-hidden="true" />{label}<ChevronDown size={16} aria-hidden="true" /></span>
          <strong className="metric-value">{number.format(value)}</strong>
          <small className="muted">{detail}</small>
        </button>)}
      </div>
      {libraryWords && <WordList key={libraryWords} id="progress-library-words"
        label={libraryWords === 'recalled' ? 'Recalled meanings' : 'Started meanings'}
        total={libraryWords === 'recalled' ? summary.recall.size : summary.started}
        entries={allWords.filter(({ id }) => (libraryWords === 'recalled' ? summary.recall : summary.startedIds).has(id))} />}
      <section className="panel global-review-progress" aria-label="Review workload">
        <div><span className="metric-label"><RotateCcw size={18} aria-hidden="true" /> Review workload</span>
          <strong>{number.format(summary.due)} due now</strong><p className="small muted">{number.format(summary.upcoming)} more scheduled in the next 7 days</p></div>
        <button className="button secondary compact" type="button" disabled={busy || (!summary.due && !snapshot.sessions.some(({ type }) => type === 'review'))} onClick={onReview}>Review all packs <ArrowRight size={16} /></button>
      </section>
    </section>

    <section aria-labelledby="progress-packs">
      <div className="section-heading"><h2 id="progress-packs">Your packs</h2></div>
      <div className="pack-progress-list">
        {packs.map((item) => {
          const { pack, words } = item;
          const open = expanded === pack.id;
          const detailId = `progress-${pack.id}`;
          const wordsId = `${detailId}-words`;
          const label = pack.kind === 'source' ? pack.edition : pack.locale === 'pt-BR' ? 'Brazilian Portuguese' : 'European Portuguese';
          const film = open && pack.coverage.length ? coverage(pack, snapshot.progress, now, summary.recall) : undefined;
          return <section className="panel pack-progress" key={pack.id} aria-labelledby={`${detailId}-heading`}>
            <h3 id={`${detailId}-heading`}><button className="pack-progress-toggle" aria-expanded={open} aria-controls={open ? detailId : undefined}
              type="button" onClick={() => { setExpanded(open ? undefined : pack.id); setPackWords(undefined); }}>
              <span className="pack-progress-title"><PackCrest pack={pack} size={32} />
                <span><strong>{pack.title}</strong><small>{pack.id === active?.id ? 'Current focus · ' : ''}{label}</small></span>
              </span>
              <ChevronDown size={18} aria-hidden="true" />
            </button></h3>
            <div className="pack-progress-counts">
              {packStatuses.map(([status, name]) => <button key={status} type="button" className="pack-count"
                aria-expanded={open && packWords === status} aria-controls={open && packWords === status ? wordsId : undefined}
                onClick={() => { setExpanded(pack.id); setPackWords(open && packWords === status ? undefined : status); }}>
                <strong>{number.format(words[status].length)}</strong><span>{name}</span>
              </button>)}
            </div>
            {open && <div className="pack-progress-details" id={detailId}>
              {packWords && <WordList key={packWords} id={wordsId} label={packStatuses.find(([id]) => id === packWords)?.[1] ?? ''}
                entries={words[packWords]} pack={pack} />}
              <div className="pack-progress-actions">
                {pack.id !== active?.id && action(item)}
                <button className="button secondary compact" type="button" disabled={busy} onClick={() => onBrowse(pack)}>Browse this pack</button>
              </div>
              {pack.kind === 'source' && <SourceExplorer key={pack.key} pack={pack} recalled={summary.recall} />}
              {film && film.fraction !== null && <section className="film-progress">
                <h4>Subtitle coverage</h4>
                <div className="stat-line">
                  <div><span>{number.format(film.familiar)} of {number.format(film.total)} eligible subtitle tokens</span><b>{percent.format(film.fraction)}</b></div>
                  <progress value={film.familiar} max={film.total} aria-label="Subtitle coverage" />
                  <small>Based on delayed meaning recall and an estimated recall of at least 90%.</small>
                </div>
                {!snapshot.config.spoilers && <details className="film-progress-segments">
                  <summary>Coverage by film segment</summary>
                  {[...film.segments].sort(([a], [b]) => a - b).map(([time, segment]) => <div className="stat-line" key={time}>
                    <div><span>{timestamp(time)}–{timestamp(time + 300_000)}</span><b>{percent.format(segment.mastered / segment.total)}</b></div>
                    <progress value={segment.mastered} max={segment.total} aria-label={`Coverage at ${timestamp(time)}`} />
                  </div>)}
                </details>}
              </section>}
            </div>}
          </section>;
        })}
      </div>
    </section>

    <section aria-labelledby="recent-practice">
      <div className="section-heading"><h2 id="recent-practice">Recent practice</h2><p className="small muted">Last 7 days</p></div>
      <div className="progress-grid">
        <section className="panel section-panel" aria-label="Answers by day">
          <h3>{answersLabel(totalAnswers)}</h3>
          <ol className="practice-week">
            {summary.days.map(({ date, answers }) => <li key={date} aria-label={`${dateLabel.format(new Date(date))}, ${answersLabel(answers)}`}>
              <span className="practice-count" aria-hidden="true">{number.format(answers)}</span>
              <span className="practice-bar" aria-hidden="true"><span style={{ height: `${answers / maxAnswers * 100}%` }} /></span>
              <span aria-hidden="true">{weekday.format(new Date(date))}</span>
            </li>)}
          </ol>
        </section>
        <details className="panel section-panel progress-accuracy">
          <summary>Accuracy by skill <ArrowDown size={16} aria-hidden="true" /></summary>
          {summary.accuracy.length ? summary.accuracy.map(({ skill, correct, answers }) => <div className="stat-line" key={skill}>
            <div><span>{skillLabels[skill]}</span><b>{percent.format(correct / answers)}</b></div>
            <progress value={correct} max={answers} aria-label={`Accuracy for ${skillLabels[skill]}`} />
            <small>{number.format(correct)} correct of {number.format(answers)}</small>
          </div>) : <p className="muted small">Accuracy appears after you answer review questions.</p>}
        </details>
      </div>
    </section>
  </div>;
}

function bufferLabel(ready: number, dailyNew: number) {
  const days = Math.floor(ready / dailyNew);
  if (!days) return 'Less than 1 day of new cards';
  const remainder = ready % dailyNew;
  return `${number.format(days)} full ${days === 1 ? 'day' : 'days'}${remainder ? ` + ${number.format(remainder)} extra` : ''}`;
}
