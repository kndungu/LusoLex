import { useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, BookOpenText, Check, ChevronDown, RotateCcw } from 'lucide-react';
import type { StudySnapshot } from './db';
import type { Pack } from './pack';
import { summarizeProgress } from './progress-summary';
import { SourceExplorer } from './source-authoring';
import { PackCrest } from './pack-cover';
import { coverage, skillLabels } from './study';

const number = new Intl.NumberFormat('en');
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });
const weekday = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' });
const dateLabel = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
const answersLabel = (count: number) => `${number.format(count)} ${count === 1 ? 'answer' : 'answers'}`;

function Metric({ icon, label, value, detail }: { icon: ReactNode; label: string; value: number; detail: string }) {
  return <section className="panel metric">
    <h3 className="metric-label"><span aria-hidden="true">{icon}</span>{label}</h3>
    <p className="metric-value">{number.format(value)}</p>
    <p className="muted small">{detail}</p>
  </section>;
}

function timestamp(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function ProgressPage({ active, snapshot, now, practiceAudio, busy, onPractice, onBrowse, onResume }: {
  active: Pack; snapshot: StudySnapshot; now: Date; practiceAudio: boolean; busy: boolean;
  onPractice: (pack: Pack, intent: 'learn' | 'review') => void;
  onBrowse: (pack: Pack) => void; onResume: () => void;
}) {
  const summary = useMemo(() => summarizeProgress(snapshot, now, practiceAudio), [snapshot, now, practiceAudio]);
  const [expanded, setExpanded] = useState<string>();
  const packs = [...summary.packs].sort((a, b) => Number(b.pack.id === active.id) - Number(a.pack.id === active.id)
    || a.pack.title.localeCompare(b.pack.title));
  const maxAnswers = Math.max(1, ...summary.days.map(({ answers }) => answers));
  const totalAnswers = summary.days.reduce((total, { answers }) => total + answers, 0);
  const expandedPack = packs.find(({ pack }) => pack.id === expanded)?.pack;
  const film = expandedPack?.coverage.length ? coverage(expandedPack, snapshot.progress, now, summary.recall) : undefined;
  const savedPack = snapshot.releases.find(({ key }) => key === snapshot.session?.packKey);

  return <div className="learner-progress">
    <section aria-labelledby="portuguese-progress">
      <div className="section-heading">
        <h2 id="portuguese-progress">Your Portuguese</h2>
        {savedPack && <button className="button secondary compact" type="button" onClick={onResume}>
          Resume session <ArrowRight size={16} aria-hidden="true" />
        </button>}
      </div>
      <div className="metrics">
        <Metric icon={<BookOpenText size={20} />} label="Meanings started" value={summary.started} detail="Each meaning counted once" />
        <Metric icon={<Check size={20} />} label="Meanings recalled" value={summary.recall.size} detail="After spaced review" />
        <Metric icon={<RotateCcw size={20} />} label="Reviews due" value={summary.due} detail="Downloaded packs" />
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
        <section className="panel section-panel"><h3>Accuracy by skill</h3>
          {summary.accuracy.length ? summary.accuracy.map(({ skill, correct, answers }) => <div className="stat-line" key={skill}>
            <div><span>{skillLabels[skill]}</span><b>{percent.format(correct / answers)}</b></div>
            <progress value={correct} max={answers} aria-label={`Accuracy for ${skillLabels[skill]}`} />
            <small>{answersLabel(answers)}</small>
          </div>) : <p className="muted small">Accuracy appears after you answer review questions.</p>}
        </section>
      </div>
    </section>

    <section aria-labelledby="progress-packs">
      <div className="section-heading"><h2 id="progress-packs">Your packs</h2></div>
      <div className="pack-progress-list">
        {packs.map(({ pack, recalled, learning, ready, preparing, due, next }) => {
          const open = expanded === pack.id;
          const detailId = `progress-${pack.id}`;
          const label = pack.kind === 'source' ? pack.edition : pack.locale === 'pt-BR' ? 'Brazilian Portuguese' : 'European Portuguese';
          return <section className="panel pack-progress" key={pack.id}>
            <h3><button className="pack-progress-toggle" aria-expanded={open} aria-controls={open ? detailId : undefined}
              type="button" onClick={() => setExpanded(open ? undefined : pack.id)}>
              <span className="pack-progress-title"><PackCrest pack={pack} size={30} />
                <span><strong>{pack.title}</strong><small>{pack.id === active.id ? 'Active pack · ' : ''}{label}</small></span>
              </span>
              <ChevronDown size={18} aria-hidden="true" />
            </button></h3>
            <dl className="pack-progress-counts">
              <div><dt>Recalled</dt><dd>{number.format(recalled)}</dd></div>
              <div><dt>In practice</dt><dd>{number.format(learning)}</dd></div>
              <div><dt>Ready to start</dt><dd>{number.format(ready)}</dd></div>
              <div><dt>In preparation</dt><dd>{number.format(preparing)}</dd></div>
            </dl>
            {open && <div className="pack-progress-details" id={detailId}>
              <div className="pack-progress-actions">
                {!snapshot.session && (due > 0 || next > 0) && <button className="button primary compact" type="button" disabled={busy}
                  onClick={() => onPractice(pack, due ? 'review' : 'learn')}>
                  {due ? `Review this pack · ${number.format(due)} due` : 'Study this pack'}
                </button>}
                <button className="button secondary compact" type="button" disabled={busy} onClick={() => onBrowse(pack)}>Browse this pack</button>
              </div>
              {pack.kind === 'source' && <SourceExplorer key={pack.key} pack={pack} />}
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
  </div>;
}
