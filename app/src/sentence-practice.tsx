import { LocalRecording } from './session';
import { ExerciseCue } from './exercise-cue';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Undo2 } from 'lucide-react';
import { AudioButton } from './media';
import { type Entry, type Pack } from './pack';
import { pronunciationFor, alternatePronunciations } from "./pronunciations";
import { additionalExamples, isStudyReady, type SentenceReview } from './study';
import { dailyTotals, studiedIds } from './progress-model';
import { sentenceIdentity, sentenceQueue, sentenceRating } from './sentence-schedule';
import { recordSentenceCompletion, type StudySnapshot } from './db';
import { useStudyDatabase } from './study-database-context';

export function sentenceWords(sentence: string) {
  const clean = sentence.trim().normalize('NFC');
  if (!/^[\p{L}]+(?: +[\p{L}]+)*[.!?]$/u.test(clean)) return [];
  const words = clean.slice(0, -1).toLocaleLowerCase('pt').split(/ +/);
  return words.length >= 4 && words.length <= 9 ? words : [];
}
export function scrambledIndices(words: string[], seed: number) {
  const order = words.map((_, index) => index);
  let state = seed >>> 0;
  for (let i = order.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (order.every((index, i) => words[index] === words[i])) {
    const index = words.findIndex(word => word !== words[0]);
    if (index > 0) [order[0], order[index]] = [order[index], order[0]];
  }
  return order;
}
export function firstMismatch(words: string[], picked: number[]) {
  return picked.findIndex((index, position) => words[index] !== words[position]);
}
type Candidate = { entry: Entry; pack: Pack; key: string };
export function sentenceCandidates(packs: Pack[], ids: Set<string>) {
  const seen = new Set<string>();
  const result: Candidate[] = [];
  for (const pack of packs) for (const entry of pack.entries) {
    if (!ids.has(entry.id) || !isStudyReady(entry, pack) || !entry.example || !entry.media.example_audio) continue;
    const locale=pack.sourceAudioLocales?.[entry.id] ?? entry.locale;
    const variants=[entry];
    for (const example of additionalExamples(entry)) {
      const query={sense:entry.id,locale,kind:'example' as const,text:example.sentence};
      const recording=pronunciationFor(query) ?? alternatePronunciations(query)[0];
      if (recording) variants.push({...entry,example,media:{...entry.media,example_audio:'shared-audio:'+recording.sha256}});
    }
    for (const variant of variants) {
      if (!variant.example || new Set(sentenceWords(variant.example.sentence)).size<2) continue;
      const key=[entry.id,locale,variant.example.sentence,variant.media.example_audio].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({entry:variant,pack,key});
    }
  }
  return result;
}

type ShadowActions = {savedIds?:string[]; onSave?:(id:string,locale:string)=>void};
type Outcome = Pick<SentenceReview, 'sentenceId' | 'rating'>;
type Scheduled = Candidate & { sentenceId: string };
type Attempt = { slowed?: boolean; id?: string; written?: boolean; picked: number[]; misses: number; hint: boolean; blockHint?: boolean; done: boolean; guided: boolean; seed: number };
function initialAttempt(): Attempt {
  return { id: crypto.randomUUID(), picked: [], misses: 0, hint: false, done: false, guided: false, seed: Math.floor(Math.random() * 2 ** 32) };
}
export function SentenceBuilder({ savedIds,onSave,candidate, onNext, onSkip, onSentenceComplete, sentenceId }: ShadowActions & { sentenceId?: string; candidate: Candidate; onNext: () => void; onSkip: () => void; onSentenceComplete?: (id: string, result?: Outcome) => Promise<void> }) {
  const database = useStudyDatabase();
  const storageKey = 'lusolex-build:' + database.name + ':' + candidate.key;
  const [attempt, setAttempt] = useState<Attempt>(() => {
    try {
      const previous = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Attempt | null;
      if (previous && !previous.done && Array.isArray(previous.picked)) return { ...previous, id: previous.id ?? crypto.randomUUID() };
    } catch { /* New attempt when local persistence is unavailable. */ }
    return initialAttempt();
  });
  const [played, setPlayed] = useState(false);
  const [selected, setSelected] = useState<number>();
  const [failed, setFailed] = useState(false);
  const [checked, setChecked] = useState(false);
  const saving = useRef(false);
  const [saveError, setSaveError] = useState("");
  const [busy, setBusy] = useState(false);
  const audioFailed = useCallback(() => {
    setFailed(true);
    setAttempt(previous => {
      const next = { ...previous, written: true };
      try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Optional draft. */ }
      return next;
    });
  }, [storageKey]);
  const audioPlayed = useCallback(() => { setPlayed(true); setFailed(false); }, []);
  const { entry, pack } = candidate;
  const example = entry.example!;
  const locale = pack.sourceAudioLocales?.[entry.id] ?? entry.locale;
  const words = sentenceWords(example.sentence);
  const tiles = attempt.guided ? Array.from({ length: Math.ceil(words.length / 2) }, (_, i) => words.slice(i * 2, i * 2 + 2).join(' ')) : words;
  const order = scrambledIndices(tiles, attempt.seed);
  const mismatch = firstMismatch(tiles, attempt.picked);
  function update(patch: Partial<Attempt>) {
    const next = { ...attempt, ...patch };
    setAttempt(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Practice remains usable. */ }
  }
  function toggle(index: number) {
    if (attempt.done || saving.current) return;
    setChecked(false);
    setSelected(index);
    update({ picked: attempt.picked.includes(index) ? attempt.picked.filter(x => x !== index) : [...attempt.picked, index] });
  }
  function move(direction: number) {
    if (saving.current) return;
    const index = attempt.picked.indexOf(selected ?? -1);
    if (index < 0 || index + direction < 0 || index + direction >= attempt.picked.length) return;
    const picked = [...attempt.picked];
    [picked[index], picked[index + direction]] = [picked[index + direction], picked[index]];
    setChecked(false); update({ picked });
  }
  async function check() {
    if (saving.current || attempt.done) return;
    setChecked(true);
    if (mismatch < 0 && attempt.picked.length === tiles.length) {
      saving.current = true;
      setBusy(true);
      setSaveError("");
      try {
        const id = attempt.id!;
        const assisted = Boolean(attempt.hint || attempt.guided || attempt.written || failed);
        const result = sentenceId ? { sentenceId, slowed:Boolean(attempt.slowed), rating: sentenceRating(attempt.misses, assisted) } : undefined;
        if (onSentenceComplete) await onSentenceComplete(id, result);
        else await recordSentenceCompletion(id, database, new Date(), result);
        update({ done: true });
      } catch {
        setSaveError("Your sentence could not be saved. Check it again to retry.");
        return;
      } finally { saving.current = false; setBusy(false); }
      try { localStorage.setItem(storageKey + ':result', JSON.stringify({ at: new Date().toISOString(), firstTry: attempt.misses === 0, assisted: attempt.hint || attempt.guided || failed, misses: attempt.misses })); } catch { /* Optional practice history. */ }
    }
    else update({ misses: attempt.misses + 1 });
  }
  const enabled = played || failed;
  return <article className="panel sentence-builder" data-mode="blocks">
    <div className="practice-cue"><ExerciseCue mode="blocks"/><small className="exercise-locale">{locale}{attempt.guided && ' · Word groups'}</small></div>
    <h2>Build what you hear</h2>

    <AudioButton sense={entry.id} locale={locale} kind="example" repeatable={attempt.done} onSlow={()=>{ if (!attempt.done && !attempt.slowed) update({slowed:true}); }} id={entry.media.example_audio} text={example.sentence} label="Play sentence" autoPlay={Boolean(sentenceId) && !attempt.done} onFailure={audioFailed} onPlayback={audioPlayed}/>
    {failed && <div className="example-box" role="status">Recording unavailable. You can practise from the written sentence instead.<p lang={locale}>{example.sentence}</p></div>}
    <div className="sentence-tray sentence-answer" lang={locale} role="group" aria-label="Your sentence">
      {attempt.picked.length ? attempt.picked.map((index, position) => <button key={index} type="button" className={'sentence-tile placed' + (checked && mismatch === position ? ' misplaced' : '')} onClick={() => toggle(index)} disabled={attempt.done} aria-label={tiles[index] + ', return to bank'}>{tiles[index]}</button>) : <span className="muted">Tap the words in the order you hear them</span>}
    </div>
    <div className="sentence-tray" lang={locale} role="group" aria-label="Word bank">
      {order.map(index => <button key={index} className="sentence-tile" disabled={!enabled || attempt.done || attempt.picked.includes(index)} onClick={() => toggle(index)}>{tiles[index]}</button>)}
    </div>
    <div aria-live="polite">
      {saveError && <p role="alert">{saveError}</p>}
      {attempt.done ? <div className="example-box"><strong><Check size={18}/> {attempt.misses || attempt.hint || attempt.guided || attempt.written || failed ? 'Practice complete' : 'Correct order!'}</strong><p lang={locale}>{example.sentence}</p><p>{example.translation}</p><p><strong>{entry.lemma}</strong> · {entry.gloss}</p></div>
        : checked && mismatch >= 0 ? <p className="message">Listen again from block {mismatch + 1}. Tap a placed block to return it.</p> : null}
      {!attempt.done && attempt.blockHint && <p className="hint-copy">Next block · {tiles[mismatch >= 0 ? mismatch : attempt.picked.length]}</p>}
      {!attempt.done && attempt.hint && <div className="example-box">{example.translation}</div>}
    </div>
    {attempt.done && <details className="shadow-practice"><summary>Speak along</summary>
      <p className="muted small">Listen, record yourself and compare your rhythm with the sentence above.</p>
      <LocalRecording reference={example.sentence}/>
      {onSave && <button className="button secondary compact" disabled={savedIds?.includes(entry.id)} onClick={()=>onSave(entry.id,locale)}>
        {savedIds?.includes(entry.id) ? 'In Deep Dive' : 'Add “'+entry.lemma+'” to Deep Dive'}
      </button>}
    </details>}
    {attempt.done ? <button className="button primary" onClick={onNext}>Next sentence <ArrowRight size={18}/></button> : <div className="sentence-actions">
      {attempt.picked.length > 1 && <><button className="button subtle compact" aria-label="Move last selected left" disabled={selected === undefined || attempt.picked.indexOf(selected) <= 0} onClick={() => move(-1)}><ArrowLeft size={17}/></button>
      <button className="button subtle compact" aria-label="Move right" disabled={selected === undefined || !attempt.picked.includes(selected) || attempt.picked.indexOf(selected) === attempt.picked.length - 1} onClick={() => move(1)}><ArrowRight size={17}/></button></>}
      <button className="button subtle" disabled={busy || !attempt.picked.length} onClick={() => {setChecked(false); update({ picked: attempt.picked.slice(0, -1) });}}><Undo2 size={16}/> Undo</button>
      <button className="button subtle" onClick={() => update({ hint: true, blockHint: attempt.hint })} disabled={busy || attempt.blockHint}>{attempt.hint ? 'Next block' : 'Show hint'}</button>
      {!attempt.guided && attempt.misses > 0 && <button className="button secondary" disabled={busy} onClick={() => { setChecked(false); update({ guided: true, picked: [], hint: false }); }}>Try word groups</button>}
      <button className="button subtle" disabled={busy} onClick={onSkip}>Skip</button>
      <button className="button primary" disabled={busy || !enabled || attempt.picked.length !== tiles.length} onClick={check}>Check</button>
    </div>}
  </article>;
}
export function SentencePractice({ savedIds,onSave,snapshot, now, onSentenceComplete }: ShadowActions & {
  snapshot: StudySnapshot; now: Date; onSentenceComplete: (id: string, result?: Outcome) => Promise<void>;
}) {
  const database = useStudyDatabase();
  const resumeKey = 'lusolex.sentence.current:' + database.name;
  const [pool, setPool] = useState<Scheduled[]>();
  const [active, setActive] = useState<Scheduled>();
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  const currentTime = useMemo(() => new Date(Math.max(now.getTime(),clock)), [now,clock]);
  const { sentences, sentenceGoal } = dailyTotals(snapshot,currentTime);

  useEffect(() => {
    let cancelled = false;
    const ids = studiedIds(snapshot.introductions, snapshot.progress);
    const candidates = sentenceCandidates(snapshot.packs, ids);
    void Promise.all(candidates.map(async candidate => {
      const { pack, entry } = candidate;
      const locale = pack.sourceAudioLocales?.[entry.id] ?? entry.locale;
      const sentenceId = await sentenceIdentity(locale,sentenceWords(entry.example!.sentence));
      return { ...candidate, sentenceId };
    })).then(items => {
      if (!cancelled) { setPool(items); setError(false); }
    }).catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [snapshot.packs, snapshot.introductions, snapshot.progress, refresh]);

  const plan = useMemo(() => sentenceQueue(pool ?? [],snapshot,currentTime), [pool,snapshot,currentTime]);
  const ready = plan.available.filter(item => !skipped.has(item.sentenceId));
  useEffect(() => {
    if (!pool || active || !ready.length) return;
    let resume: string | null = null;
    try { resume = localStorage.getItem(resumeKey); } catch { /* Use the highest priority card. */ }
    const next = ready.find(item => item.sentenceId === resume) ?? ready[0];
    setActive(next);
    try { localStorage.setItem(resumeKey,next.sentenceId); } catch { /* In-memory session. */ }
  }, [active, pool, ready, resumeKey]);

  function advance(skip: boolean) {
    if (!active) return;
    if (skip) setSkipped(previous => new Set(previous).add(active.sentenceId));
    try { localStorage.removeItem(resumeKey); } catch { /* In-memory session. */ }
    setClock(Date.now());
    setActive(undefined);
  }
  const due = active && plan.cards.get(active.sentenceId)?.due;
  const dateLabel = (date: Date) => new Intl.DateTimeFormat('en', {
    weekday:'short', day:'numeric', month:'short', hour:'numeric', minute:'2-digit', timeZone:snapshot.config.timezone,
  }).format(date);
  return <section className="practice-room">
    <div className="practice-goal">
      <div className="session-progress"><strong>Sentence practice</strong><span>{sentences}{sentenceGoal ? ' / ' + sentenceGoal : ''} today</span></div>
      {sentenceGoal > 0 && <progress max={sentenceGoal} value={Math.min(sentences,sentenceGoal)} aria-label="Daily sentence goal"/>}
    </div>
    {active ? <>
      <div className="session-progress"><span>{active.pack.title}</span>
        <span>{due && due > currentTime ? 'Next review · ' + dateLabel(due) : due ? 'Due for review' : 'New sentence'}</span>
      </div>
      <SentenceBuilder savedIds={savedIds} onSave={onSave} key={active.key} candidate={active} sentenceId={active.sentenceId}
        onSentenceComplete={onSentenceComplete} onNext={() => advance(false)} onSkip={() => advance(true)}/>
    </> : error ? <button className="button secondary" onClick={() => setRefresh(n => n+1)}>Retry loading sentences</button>
      : !pool || ready.length ? <p role="status">Finding your next sentence…</p>
      : <div className="panel practice-empty">
        <div className="waveform" aria-hidden="true">{[10,18,32,14,24,46,28,12,30,18,9].map((h,i)=><i key={i} style={{height:h}}/>)}</div>
        <h2>{!pool.length ? 'Build what you hear' : skipped.size ? 'You’ve reached the skipped sentences' : 'All caught up'}</h2>
        {!pool.length && <p>Learn a word with a recorded example to unlock sentence practice.</p>}
        {plan.nextDue && <p>Next review · {dateLabel(plan.nextDue)}</p>}
        {skipped.size > 0 && <button className="button primary" onClick={() => setSkipped(new Set())}>Revisit skipped sentences</button>}
        <a className="button secondary" href="#today">Back to Today</a>
      </div>}
  </section>;
}
