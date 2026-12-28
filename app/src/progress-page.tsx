import { AudioCoverage } from './audio-coverage';
import { ListeningStats } from './listening';
import type { Session } from '@supabase/supabase-js';
import { PackBar, VocabularyPanel } from './progress-bars';
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowRight, BookOpenText, Check, ChevronDown, RotateCcw } from 'lucide-react';
import type { StudySnapshot } from './db';
import type { Entry, Pack } from './pack';
import { summarizeProgress, type LearningDimension } from './progress-summary';
import { SourceExplorer } from './source-authoring';
import { PackCrest } from './pack-cover';
import { missingEnrichment } from './enrichment';
import { coverage, isSnoozed, snoozePriority, skillLabels, type Skill } from './study';
import { ActivityCalendar } from './study-activity';
import { TodayPlanCards } from './today-plan-cards';

const number = new Intl.NumberFormat('en');
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });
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

export function ProgressPage({ account, active, snapshot, now, practiceAudio, busy, onPractice, onBrowse, onReview, tuitionPanel, onRestoreWord }: {
  account?: Session; tuitionPanel?: ReactNode; active?: Pack; snapshot: StudySnapshot; now: Date; practiceAudio: boolean; busy: boolean;
  onPractice: (pack: Pack, intent: 'learn' | 'review') => void;
  onBrowse: (pack: Pack) => void;
  onRestoreWord: (id: string) => void;
  onReview: (skills?: readonly Skill[]) => void;
}) {
  const [view,setView] = useState('Overview');
  const summary = useMemo(() => summarizeProgress(snapshot, now, practiceAudio), [snapshot, now, practiceAudio]);
  const [expanded, setExpanded] = useState<string>();
  const [packWords, setPackWords] = useState<PackStatus>();
  const savedReview = snapshot.sessions.some(({ type }) => type === 'review');
  const [selectedDimension, setSelectedDimension] = useState<LearningDimension>();
  const [libraryWords, setLibraryWords] = useState<'started' | 'recalled' | 'established'>();
  const activeProgress = summary.packs.find(({ pack }) => pack.id === active?.id);
  const packs = [...summary.packs].sort((a, b) => Number(b.pack.id === active?.id) - Number(a.pack.id === active?.id)
    || a.pack.title.localeCompare(b.pack.title));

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
    <div className="view-switch" role="group" aria-label="Progress view">
      {['Overview','Packs','Skills','Deep Dive'].map(name=><button key={name} type="button" aria-pressed={name===view} onClick={()=>setView(name)}>{name}</button>)}
    </div>
    {view === 'Overview' && <>
    <ActivityCalendar snapshot={snapshot} now={now} />
    <VocabularyPanel snapshot={snapshot} vocabulary={summary} account={account}/>
    {Object.entries(snapshot.config.reviewSnoozes ?? {}).some(([id]) => isSnoozed(snapshot.config, id, now) || snoozePriority(snapshot.config, id, now)) &&
      <section className="panel section-panel"><h2>Skipped words</h2>
        <p className="muted small">These words return automatically. Bring any of them back sooner.</p>
        {Object.entries(snapshot.config.reviewSnoozes ?? {}).filter(([id]) => isSnoozed(snapshot.config, id, now) || snoozePriority(snapshot.config, id, now)).map(([id, item]) => {
          const entry = allWords.find(word => word.id === id);
          return <div key={id} className="tuition-row"><div><strong>{entry?.lemma ?? id}</strong> <span className="muted small">{item.until && isSnoozed(snapshot.config, id, now) ? 'Returns ' + item.until : 'Later in review'}</span></div>
            <button type="button" className="button subtle compact" disabled={busy} onClick={() => onRestoreWord(id)}>Restore</button></div>;
        })}
      </section>}
    <AudioCoverage snapshot={snapshot} active={active} now={now}/>
    </>}
    {view === 'Deep Dive' && tuitionPanel}
    {view === 'Packs' && <>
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
            <PackBar pack={pack} vocabulary={summary}/>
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
              {pack.kind !== 'practice' && <section className="pack-comprehension">
                <h4>Exercise materials</h4>
                <p className="small muted">{number.format(pack.entries.filter(entry => missingEnrichment(entry, pack).length === 0).length)} of {number.format(pack.entries.length)} meanings fully enriched</p>
              </section>}
              {item.comprehension.total > 0 && <section className="pack-comprehension">
                <h4>Vocabulary coverage</h4>
                {([['Reading', item.comprehension.reading], ['Listening', item.comprehension.listening],
                  ['Active vocabulary', item.comprehension.production]] as const).map(([label, count]) => <div className="stat-line" key={label}>
                  <div><span>{label}</span><b>{percent.format(count / item.comprehension.total)}</b></div>
                  <progress value={count} max={item.comprehension.total} aria-label={label + ' vocabulary coverage'} />
                  <small>{number.format(count)} of {number.format(item.comprehension.total)} mapped meanings</small>
                </div>)}
                <p className="muted small">Estimates use demonstrated vocabulary recall and include meanings still in preparation.</p>
              </section>}
              {pack.kind === 'source' && <SourceExplorer key={pack.key} pack={pack} recalled={summary.recall} />}
              {film && film.fraction !== null && <section className="film-progress">
                <h4>Subtitle coverage</h4>
                <div className="stat-line">
                  <div><span>{number.format(film.familiar)} of {number.format(film.total)} eligible subtitle tokens</span><b>{percent.format(film.fraction)}</b></div>
                  <progress value={film.familiar} max={film.total} aria-label="Subtitle coverage" />
                  <small>Based on delayed meaning recall and the configured recall target.</small>
                </div>
                {!snapshot.config.spoilers && (() => {
                  const practiceSegment = [...film.segments].filter(([, segment]) => segment.mastered > 0)
                    .sort((a, b) => b[1].mastered / b[1].total - a[1].mastered / a[1].total || a[0] - b[0])[0];
                  return practiceSegment && <div className="study-reference">
                    <strong>Return to the film</strong>
                    <p>Rewatch {timestamp(practiceSegment[0])}–{timestamp(practiceSegment[0] + 300_000)} using your own copy.
                      Listen for familiar words before turning on subtitles.</p>
                  </div>;
                })()}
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

    </>}
    {view === 'Skills' && <>
    <section aria-labelledby="portuguese-progress">
      <div className="section-heading"><h2 id="portuguese-progress">Your Portuguese</h2></div>
      <div className="metrics progress-metrics">
        {([
          { id: 'started', label: 'Meanings started', value: summary.started, detail: 'Across all your packs', Icon: BookOpenText },
          { id: 'recalled', label: 'Recalled now', value: summary.recall.size, detail: 'Based on spaced review', Icon: Check },
          { id: 'established', label: 'Established', value: summary.established.size, detail: 'Retained across available core skills', Icon: Check },
        ] as const).map(({ id, label, value, detail, Icon }) => <button key={id} type="button" className="panel metric progress-metric"
          aria-expanded={libraryWords === id} aria-controls={libraryWords === id ? 'progress-library-words' : undefined}
          onClick={() => setLibraryWords(libraryWords === id ? undefined : id)}>
          <span className="metric-label"><Icon size={18} aria-hidden="true" />{label}<ChevronDown size={16} aria-hidden="true" /></span>
          <strong className="metric-value">{number.format(value)}</strong>
          <small className="muted">{detail}</small>
        </button>)}
      </div>
      {libraryWords && <WordList key={libraryWords} id="progress-library-words"
        label={libraryWords === 'established' ? 'Established meanings' : libraryWords === 'recalled' ? 'Recalled meanings' : 'Started meanings'}
        total={libraryWords === 'established' ? summary.established.size : libraryWords === 'recalled' ? summary.recall.size : summary.started}
        entries={allWords.filter(({ id }) => (libraryWords === 'established' ? summary.established : libraryWords === 'recalled' ? summary.recall : summary.startedIds).has(id))} />}
      <div className="section-heading skill-section-heading"><h3>Your vocabulary skills</h3><span className="small muted">Across downloaded packs</span></div>
      <div className="competency-grid">
        {summary.dimensions.map((dimension) => <button className="panel competency-card" key={dimension.id} type="button"
          aria-expanded={selectedDimension === dimension.id}
          onClick={() => setSelectedDimension(selectedDimension === dimension.id ? undefined : dimension.id)}>
          <div className="competency-title"><strong>{dimension.label}</strong><ChevronDown size={16} aria-hidden="true" /></div>
          <div className="competency-count"><strong>{number.format(dimension.known.size)}</strong><small> of {number.format(dimension.eligible.size)}</small></div>
          <progress value={dimension.known.size} max={Math.max(1, dimension.eligible.size)}
            aria-label={dimension.label + ' ' + (dimension.self ? 'self-assessed practice' : 'retained vocabulary')} />
          <span className="muted small">{dimension.self ? 'Self-assessed practice' : 'Delayed recall at your target retention'}</span>
        </button>)}
      </div>
      {selectedDimension && (() => {
        const dimension = summary.dimensions.find(({ id }) => id === selectedDimension)!;
        const remaining = allWords.filter(({ id }) => dimension.eligible.has(id) && !dimension.known.has(id));
        return <section className="panel skill-detail">
          <div className="section-heading"><h3>{dimension.label}</h3>
            {dimension.due > 0 && <button className="button secondary compact" disabled={busy}
              onClick={() => onReview(savedReview ? undefined : dimension.skills)}>{savedReview ? 'Resume review' : 'Practise due cards'} <ArrowRight size={16} /></button>}</div>
          <p className="muted small">{dimension.self ? 'These words are available for self-assessed practice.' : 'These words can benefit from more practice in this skill.'}</p>
          <WordList id="skill-words" key={dimension.id} label="Words to strengthen" entries={remaining} />
        </section>;
      })()}
      {summary.opportunity && <section className="panel practice-opportunity">
        <div><p className="muted small">Practice recommendation</p><h3>{summary.opportunity.label}</h3>
          <p>{number.format(summary.opportunity.due)} due {summary.opportunity.due === 1 ? 'exercise' : 'exercises'} to strengthen this skill.</p></div>
        <button className="button primary compact" type="button" disabled={busy} onClick={() => onReview(savedReview ? undefined : summary.opportunity!.skills)}>
          {savedReview ? 'Resume review' : 'Practise this skill'} <ArrowRight size={16} /></button>
      </section>}
      <section className="panel global-review-progress" aria-label="Review workload">
        <div><span className="metric-label"><RotateCcw size={18} aria-hidden="true" /> Review workload</span>
          <strong>{number.format(summary.due)} due now</strong><p className="small muted">{number.format(summary.upcoming)} more scheduled in the next 7 days</p></div>
        <button className="button secondary compact" type="button" disabled={busy || (!summary.due && !snapshot.sessions.some(({ type }) => type === 'review'))} onClick={() => onReview()}>Review all packs <ArrowRight size={16} /></button>
      </section>
    </section>

    <ListeningStats snapshot={snapshot}/>
    <section className="panel section-panel retention-panel" aria-label="Delayed retention">
      <h3>Long-term recall</h3>
      <p className="muted small">Independent answers after a gap of at least 7 or 30 days since the previous practice of that skill.</p>
      <div className="retention-grid">
        {summary.delayed.map(({ interval, total, correct }) => <div key={interval} className="retention-stat">
          <span className="muted">{interval}-day recall</span>
          <strong>{total ? percent.format(correct / total) : 'Awaiting evidence'}</strong>
          <small>{total ? `${number.format(correct)} of ${number.format(total)} delayed recalls` : 'Available after spaced reviews'}</small>
        </div>)}
      </div>
      <div className="retention-stat transfer-stat">
        <span className="muted">Recall in a new context</span>
        <strong>{summary.transfer.total ? percent.format(summary.transfer.correct / summary.transfer.total) : 'Awaiting evidence'}</strong>
        <small>{summary.transfer.total ? `${summary.transfer.correct} of ${summary.transfer.total} first recorded attempts at additional examples` : 'Independent first attempts at additional examples will appear here.'}</small>
      </div>
    </section>
        <details className="panel section-panel progress-accuracy">
          <summary>Accuracy by skill · Last 7 days <ArrowDown size={16} aria-hidden="true" /></summary>
          {summary.accuracy.length ? summary.accuracy.map(({ skill, correct, answers }) => <div className="stat-line" key={skill}>
            <div><span>{skillLabels[skill]}</span><b>{percent.format(correct / answers)}</b></div>
            <progress value={correct} max={answers} aria-label={`Accuracy for ${skillLabels[skill]}`} />
            <small>{number.format(correct)} correct of {number.format(answers)}</small>
          </div>) : <p className="muted small">Accuracy appears after you answer review questions.</p>}
        </details>
    </>}
  </div>;
}

function bufferLabel(ready: number, dailyNew: number) {
  const days = Math.floor(ready / dailyNew);
  if (!days) return 'Less than 1 day of new cards';
  const remainder = ready % dailyNew;
  return `${number.format(days)} full ${days === 1 ? 'day' : 'days'}${remainder ? ` + ${number.format(remainder)} extra` : ''}`;
}
