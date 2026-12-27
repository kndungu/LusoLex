import { ExerciseCue } from './exercise-cue';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Undo2 } from 'lucide-react';
import { AudioButton } from './media';
import { type Entry, type Pack } from './pack';
import { dayKey, isStudyReady, isListeningSkill } from './study';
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
    if (new Set(sentenceWords(entry.example.sentence)).size < 2) continue;
    const key = [entry.id, pack.sourceAudioLocales?.[entry.id] ?? entry.locale, entry.example.sentence, entry.media.example_audio].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ entry, pack, key });
  }
  return result;
}

type Attempt = { id?: string; picked: number[]; misses: number; hint: boolean; blockHint?: boolean; done: boolean; guided: boolean; seed: number };
function initialAttempt(): Attempt {
  return { id: crypto.randomUUID(), picked: [], misses: 0, hint: false, done: false, guided: false, seed: Math.floor(Math.random() * 2 ** 32) };
}
export function SentenceBuilder({ candidate, onNext, onSkip, onSentenceComplete }: { candidate: Candidate; onNext: () => void; onSkip: () => void; onSentenceComplete?: (id: string) => Promise<void> }) {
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
  const audioFailed = useCallback(() => setFailed(true), []);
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
    if (attempt.done) return;
    setChecked(false);
    setSelected(index);
    update({ picked: attempt.picked.includes(index) ? attempt.picked.filter(x => x !== index) : [...attempt.picked, index] });
  }
  function move(direction: number) {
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
        if (onSentenceComplete) await onSentenceComplete(id);
        else await recordSentenceCompletion(id, database);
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

    <AudioButton id={entry.media.example_audio} text={example.sentence} label="Play sentence" onFailure={audioFailed} onPlayback={audioPlayed}/>
    {failed && <div className="example-box" role="status">Recording unavailable. You can practise from the written sentence instead.<p lang={locale}>{example.sentence}</p></div>}
    <div className="sentence-tray sentence-answer" lang={locale} role="group" aria-label="Your sentence">
      {attempt.picked.length ? attempt.picked.map((index, position) => <button key={index} type="button" className={'sentence-tile placed' + (checked && mismatch === position ? ' misplaced' : '')} onClick={() => toggle(index)} disabled={attempt.done} aria-label={tiles[index] + ', return to bank'}>{tiles[index]}</button>) : <span className="muted">Tap the words in the order you hear them</span>}
    </div>
    <div className="sentence-tray" lang={locale} role="group" aria-label="Word bank">
      {order.map(index => <button key={index} className="sentence-tile" disabled={!enabled || attempt.done || attempt.picked.includes(index)} onClick={() => toggle(index)}>{tiles[index]}</button>)}
    </div>
    <div aria-live="polite">
      {saveError && <p role="alert">{saveError}</p>}
      {attempt.done ? <div className="example-box"><strong><Check size={18}/> {attempt.misses || attempt.hint || attempt.guided || failed ? 'Practice complete' : 'Correct order!'}</strong><p lang={locale}>{example.sentence}</p><p>{example.translation}</p><p><strong>{entry.lemma}</strong> · {entry.gloss}</p></div>
        : checked && mismatch >= 0 ? <p className="message">Listen again from block {mismatch + 1}. Tap a placed block to return it.</p> : null}
      {!attempt.done && attempt.blockHint && <p className="hint-copy">Next block · {tiles[mismatch >= 0 ? mismatch : attempt.picked.length]}</p>}
      {!attempt.done && attempt.hint && <div className="example-box">{example.translation}</div>}
    </div>
    {attempt.done ? <button className="button primary" onClick={onNext}>Next sentence <ArrowRight size={18}/></button> : <div className="sentence-actions">
      {attempt.picked.length > 1 && <><button className="button subtle compact" aria-label="Move last selected left" disabled={selected === undefined || attempt.picked.indexOf(selected) <= 0} onClick={() => move(-1)}><ArrowLeft size={17}/></button>
      <button className="button subtle compact" aria-label="Move right" disabled={selected === undefined || !attempt.picked.includes(selected) || attempt.picked.indexOf(selected) === attempt.picked.length - 1} onClick={() => move(1)}><ArrowRight size={17}/></button></>}
      <button className="button subtle" disabled={!attempt.picked.length} onClick={() => {setChecked(false); update({ picked: attempt.picked.slice(0, -1) });}}><Undo2 size={16}/> Undo</button>
      <button className="button subtle" onClick={() => update({ hint: true, blockHint: attempt.hint })} disabled={attempt.blockHint}>{attempt.hint ? 'Next block' : 'Show hint'}</button>
      {!attempt.guided && attempt.misses > 0 && <button className="button secondary" onClick={() => { setChecked(false); update({ guided: true, picked: [], hint: false }); }}>Try word groups</button>}
      <button className="button subtle" onClick={onSkip}>Skip</button>
      <button className="button primary" disabled={busy || !enabled || attempt.picked.length !== tiles.length} onClick={check}>Check</button>
    </div>}
  </article>;
}
export function SentencePractice({ snapshot, focus, now, onSentenceComplete }: { snapshot: StudySnapshot; focus?: Pack; now: Date; onSentenceComplete?: (id: string) => Promise<void> }) {
  const [scope, setScope] = useState('today');
  const [position, setPosition] = useState(0);
  const [round, setRound] = useState(0);
  const candidates = useMemo(() => {
    const today = dayKey(now, snapshot.config.timezone);
    const ids = new Set(snapshot.introductions.filter(item => scope !== 'today' || dayKey(new Date(item.introducedAt), snapshot.config.timezone) === today).map(item => item.entryId));
    if (scope === 'missed') {
      const missed = new Set(snapshot.reviews.filter(review => review.result !== 'correct' && (isListeningSkill(review.skill) || review.skill === 'context')).map(review => review.entryId));
      for (const id of ids) if (!missed.has(id)) ids.delete(id);
    }
    const packs = scope === 'focus' ? focus ? [focus] : [] : [...snapshot.packs].sort((a,b) => Number(b.id === focus?.id) - Number(a.id === focus?.id));
    return sentenceCandidates(packs, ids);
  }, [scope, snapshot, focus, now]);
  const total = Math.min(3, Math.max(0, candidates.length - round * 3));
  const candidate = candidates[round * 3 + position];
  return <section className="practice-room">
    <div className="view-switch practice-switch" role="group" aria-label="Practice scope">{[['today','Today’s words'],['focus','Current pack'],['all','All studied words'],['missed','Trouble spots']].map(([value,label]) => <button aria-pressed={scope === value} key={value} onClick={() => {setScope(value);setPosition(0);setRound(0);}}>{label}</button>)}</div>
    {candidate && position < total ? <><div className="session-progress"><span>{candidate.pack.title}</span><span>{position + 1} of {total}</span></div><progress max={total} value={position} aria-label="Sentence round progress"/><SentenceBuilder key={candidate.key} candidate={candidate} onSentenceComplete={onSentenceComplete} onNext={() => setPosition(p => p + 1)} onSkip={() => setPosition(p => p + 1)}/></> :
      <div className="panel practice-empty"><div className="waveform" aria-hidden="true">{[10,18,32,14,24,46,28,12,30,18,9].map((h,i)=><i key={i} style={{height:h}}/>)}</div><h2>{candidates.length ? 'Round complete' : 'Build what you hear'}</h2><p>{candidates.length ? 'Try another round or return to your daily plan.' : 'Choose a group with recorded examples, or learn a few words to unlock sentence practice.'}</p>{candidates.length > (round + 1) * 3 && <button className="button primary" onClick={() => {setPosition(0);setRound(r => r + 1);}}>Another round</button>} <a className="button secondary" href="#today">Back to Today</a></div>}
  </section>;
}
