import additions from './course-additions.json' with { type:'json' };
import { publicCourses } from './public-courses';
import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { StudySnapshot } from './db';
import type { Pack } from './pack';
import { useStudyDatabase } from './study-database-context';
import { loadSharedLexicon } from './cloud';
import { portugueseCore } from './portuguese-core';
import { breakdown, dailyTotals, milestones, nextStep, occurrences, type Vocabulary } from './progress-model';
import './progress-bars.css';

const fmt = new Intl.NumberFormat('en').format;
function percent(n: number, total: number) {
  if (!total) return '—';
  if (n && n * 1000 < total) return '<0.1%';
  return Math.min(n === total ? 100 : 99.9, Math.round(1000 * n / total) / 10) + '%';
}
function Track({ value, max, solid = value, label }: { value: number; max: number; solid?: number; label: string }) {
  const width = (n: number) => Math.min(100, n * 100 / Math.max(1, max)) + '%';
  return <span className="ll-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={Math.max(1,max)}
    aria-valuenow={Math.min(value,max)} aria-valuetext={max ? fmt(value) + ' of ' + fmt(max) : 'No target'}>
    <i style={{width: width(value)}}/><i style={{width: width(solid)}}/>
  </span>;
}

export function DailyBars({ snapshot, now, compact }: { snapshot: StudySnapshot; now: Date; compact?: boolean }) {
  const {count, goal, learned, target, sentences, sentenceGoal} = dailyTotals(snapshot, now);
  return <section className={'daily-bars' + (compact ? ' in-session' : ' panel')} aria-label="Today’s goals">
    {([['Answers',count,goal],['New words',learned,target],['Sentences',sentences,sentenceGoal]] as const).map(([label,value,max]) =>
      <div key={label}><div className="ll-values"><strong>{label}</strong><b>{max ? fmt(value) + ' / ' + fmt(max) : 'Paused'}{max > 0 && value >= max && ' ✓'}</b></div>
        <Track value={value} max={max} label={'Today · ' + label}/>

      </div>)}
  </section>;
}

type Stats = ReturnType<typeof breakdown>;
function Segments({stats, title}: {stats: Stats; title: string}) {
  return <><span className="ll-values"><strong>{fmt(stats.studied)} of {fmt(stats.total)} studied</strong><b>{percent(stats.studied,stats.total)}</b></span>
    <Track label={title} value={stats.studied} solid={stats.established} max={stats.total}/></>;
}
const groups = { established:'Established', learning:'Still learning', unseen:'Unseen' };
function Legend({stats}: {stats: Stats}) {
  return <div className="ll-legend">{(Object.keys(groups) as Array<keyof typeof groups>).map(key =>
    <span key={key}>{groups[key]} <b>{fmt(stats[key])}</b></span>)}</div>;
}

export function PackBar({ pack, vocabulary, compact }: { pack: Pack; vocabulary: Vocabulary; compact?:boolean }) {
  const [filter,setFilter] = useState<keyof typeof groups>('learning');
  const [limit,setLimit] = useState(12);
  const [open,setOpen] = useState(false);
  const stats = breakdown(pack.entries.map(entry => entry.id), vocabulary);
  const source = occurrences(pack, vocabulary.startedIds);
  const entries = open ? pack.entries.filter(({id}) => filter === (!vocabulary.startedIds.has(id) ? 'unseen' :
    vocabulary.established.has(id) ? 'established' : 'learning')) : [];
  return <div className="pack-meter">
    <button className="ll-toggle" type="button" aria-expanded={open} aria-label={pack.title + ' vocabulary breakdown, ' + stats.studied + ' of ' + stats.total + ' studied'}
      onClick={() => { if (!open) {setFilter(stats.learning ? 'learning' : stats.unseen ? 'unseen' : 'established'); setLimit(12);} setOpen(!open); }}>
      <span><Segments stats={stats} title={pack.title}/></span><ChevronDown size={16}/></button>
    {!compact && source.total > 0 && <small>{percent(source.studied,source.total)} of mapped occurrences covered</small>}
    {open && <div className="ll-detail">
      {source.total > 0 && <small>{fmt(source.studied)} of {fmt(source.total)} mapped occurrences use meanings you’ve studied. Repetitions count here.</small>}
      <div className="ll-options">{(Object.keys(groups) as Array<keyof typeof groups>).map(key =>
        <button key={key} aria-pressed={key === filter} onClick={() => {setFilter(key); setLimit(12);}}>{groups[key]} · {fmt(stats[key])}</button>)}</div>
      {!entries.length && <small>No meanings in this group yet.</small>}
      <ul>{entries.slice(0,limit).map(entry => <li key={entry.id}><b lang="pt">{entry.lemma}</b> · {entry.gloss}</li>)}</ul>
      {entries.length > limit && <button className="ll-more" onClick={() => setLimit(limit+12)}>Show more words</button>}
    </div>}
  </div>;
}

export function Lifetime({count}: {count: number}) {
  const next = nextStep(count);
  return <a className="panel ll-lifetime" href="#progress"><div><div className="ll-values"><strong>{fmt(count)} meanings studied</strong><b>Next goal · {fmt(next)}</b></div>
    <Track label="Vocabulary milestone" value={count} max={next}/></div><ChevronRight size={20}/></a>;
}

const views = ['LusoLex dictionary','My collections','Milestones'];
export function VocabularyPanel({snapshot, vocabulary, account}: {snapshot: StudySnapshot; vocabulary: Vocabulary; account?: Session}) {
  const db = useStudyDatabase();
  const [view,setView] = useState(0);
  const [refresh,setRefresh] = useState(0);
  const [status,setStatus] = useState('local');
  const cacheKey = 'lusolex.dictionary-ids:' + db.name;
  const [dictionary,setDictionary] = useState<string[] | undefined>(() => {
    if (!account) return;
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(cacheKey) ?? 'null');
      if (Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string')) return ids;
    } catch { /* Storage is optional. Only cache the index, never answers or source text. */ }
  });
  useEffect(() => {
    if (!account) return;
    const controller = new AbortController();
    const { signal } = controller;
    setStatus('checking');
    loadSharedLexicon(db, account, signal, !refresh).then(senses => {
      if (signal.aborted) return;
      const ids = senses.map(s => s.entry.id);
      setDictionary(ids);
      setStatus('current');
      try { localStorage.setItem(cacheKey, JSON.stringify(ids)); } catch { /* The live index still works. */ }
    }).catch(() => { if (!signal.aborted) setStatus('local'); });
    return () => controller.abort();
  }, [db,account,refresh,cacheKey]);
  const count = vocabulary.startedIds.size;
  const next = nextStep(count);
  const installed = snapshot.packs.flatMap(p => p.entries.map(e => e.id));
  const local = [...Object.values(additions).flat(), ...publicCourses.flatMap(course=>course.ids), ...portugueseCore.map(e => e.id), ...snapshot.packs.filter(p => p.kind !== 'practice' && p.kind !== 'draft').flatMap(p => p.entries.filter(e=>e.pos!=='Unreviewed').map(e => e.id))];
  const stats = breakdown(view === 1 ? installed : dictionary ?? local,vocabulary);
  return <section className="panel section-panel ll-vocabulary">
    <h2>{fmt(count)} meanings studied</h2>
    <p>Each meaning counts once across all packs.</p>
    <div className="ll-options">{views.map((label,i) => <button key={label} aria-pressed={view === i} onClick={() => setView(i)}>{label}</button>)}</div>
    {view === 2 ? <>
      <div className="ll-values"><strong>Next milestone · {fmt(next)}</strong><b>{fmt(next-count)} to go</b></div>
      <Track label="Next milestone" value={count} max={next}/>
      <div className="ll-steps">{milestones(count).map(step => <span key={step} data-earned={step<=count}>{step<=count && '✓ '}{fmt(step)}</span>)}</div>
    </> : <>
      {view === 0 && <p className="small">{dictionary ? 'Shared LusoLex vocabulary' : 'Core vocabulary and public courses, including uninstalled packs'}{status === 'checking' ? ' · Checking for updates…' : status === 'local' && account ? dictionary ? ' · Last synced version' : ' · Full dictionary unavailable locally' : ''}</p>}
      <Segments stats={stats} title={view === 0 && !dictionary ? 'Local vocabulary' : views[view]}/><Legend stats={stats}/>
      <p className="small muted">{view === 1 ? 'Includes every meaning in your downloaded collections, even when media is pending.' : 'Coverage changes as the library grows. Your lifetime count stays with you.'} Established means you’ve retained the meaning across its available core skills.</p>
      {!view && account && status === 'local' && <button className="button secondary compact" onClick={() => setRefresh(n => n+1)}>Download shared dictionary and media</button>}
    </>}
  </section>;
}
