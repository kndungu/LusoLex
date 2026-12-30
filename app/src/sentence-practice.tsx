import { LocalRecording } from './session';
import { ExerciseCue } from './exercise-cue';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, Undo2, Redo2, Lightbulb, Mic, ChevronRight, Minus, Trash2 } from 'lucide-react';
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
// Keep tile identity independent of its text, including repeated Portuguese words.
export function reorderBlocks(picked:number[], word:number, target?:number, after=false) {
  if(word===target)return picked;
  const next=picked.filter(id=>id!==word);
  const position=target===undefined ? next.length : next.indexOf(target);
  next.splice(position<0?next.length:position+(after?1:0),0,word);
  return next;
}

type Drop = { area:'answer'|'bank'; target?:number; after?:boolean };
type Drag = { id:number; x:number; y:number; drop?:Drop };
function WordBlocks({tiles,order,picked,selected,wrong,enabled,disabled,onSelect,onChange}:{
  tiles:string[];order:number[];picked:number[];selected?:number;wrong:number;enabled:boolean;disabled:boolean;
  onSelect:(id:number|undefined)=>void;onChange:(next:number[],selected?:number)=>void;
}) {
  const box=useRef<HTMLDivElement>(null);
  const pointer=useRef<{id:number;pointer:number;x:number;y:number;dragging:boolean}|undefined>(undefined);
  const suppressClick=useRef(false);
  const [drag,setDrag]=useState<Drag>();
  const selectedPosition=picked.indexOf(selected??-1);
  function dropAt(x:number,y:number):Drop|undefined {
    const element=document.elementFromPoint(x,y);
    if(!element||!box.current?.contains(element))return;
    if(element.closest('.sentence-bank'))return {area:'bank'};
    if(!element.closest('.sentence-answer'))return;
    const tile=element.closest<HTMLElement>('[data-word-id]');
    if(!tile)return {area:'answer'};
    const rect=tile.getBoundingClientRect();
    return {area:'answer',target:Number(tile.dataset.wordId),after:x>rect.left+rect.width/2};
  }
  function applyDrop(id:number,drop?:Drop){
    if(!drop)return;
    if(drop.area==='bank'){
      if(picked.includes(id))onChange(picked.filter(value=>value!==id));
      return;
    }
    if(!picked.includes(id)&&!enabled)return;
    onChange(reorderBlocks(picked,id,drop.target,drop.after),id);
  }
  function start(event:ReactPointerEvent<HTMLButtonElement>,id:number){
    if(disabled||event.button!==0||(!enabled&&!picked.includes(id)))return;
    suppressClick.current=false;
    pointer.current={id,pointer:event.pointerId,x:event.clientX,y:event.clientY,dragging:false};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event:ReactPointerEvent<HTMLButtonElement>){
    const active=pointer.current;if(!active||active.pointer!==event.pointerId)return;
    if(!active.dragging&&Math.hypot(event.clientX-active.x,event.clientY-active.y)<9)return;
    active.dragging=true;
    event.preventDefault();
    setDrag({id:active.id,x:event.clientX,y:event.clientY,drop:dropAt(event.clientX,event.clientY)});
  }
  function end(event:ReactPointerEvent<HTMLButtonElement>){
    const active=pointer.current;if(!active||active.pointer!==event.pointerId)return;
    pointer.current=undefined;
    setDrag(undefined);
    if(active.dragging){suppressClick.current=true;applyDrop(active.id,dropAt(event.clientX,event.clientY));}
  }
  function moveWord(id:number,direction:number,focusWord=false){
    const index=picked.indexOf(id),to=index+direction;
    if(index<0||to<0||to>=picked.length||disabled)return;
    const next=[...picked];[next[index],next[to]]=[next[to],next[index]];
    onChange(next,id);
    if(focusWord)requestAnimationFrame(()=>box.current?.querySelector<HTMLButtonElement>('.sentence-answer [data-word-id="'+id+'"]')?.focus());
  }
  function tile(id:number,placed:boolean,position?:number){
    const drop=drag?.drop;
    const target=placed&&drop?.area==='answer'&&drop.target===id&&drag?.id!==id;
    return <button key={id} type="button" data-word-id={id}
      className={'sentence-tile'+(placed?' placed':'')+(wrong===position&&placed?' misplaced':'')+
        (drag?.id===id?' dragging':'')+(target?(drop?.after?' drop-after':' drop-before'):'')}
      disabled={disabled||(!placed&&!enabled)}
      aria-label={placed?tiles[id]+', select to move':tiles[id]}
      aria-pressed={placed?selected===id:undefined}
      aria-keyshortcuts={placed?'ArrowLeft ArrowRight Delete Backspace':undefined}
      onPointerDown={event=>start(event,id)} onPointerMove={move} onPointerUp={end}
      onPointerCancel={()=>{pointer.current=undefined;setDrag(undefined);}}
      onClick={()=>{if(suppressClick.current){suppressClick.current=false;return;}if(placed)onSelect(selected===id?undefined:id);else onChange([...picked,id]);}}
      onKeyDown={event=>{
        if(!placed||disabled)return;
        if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();moveWord(id,event.key==='ArrowLeft'?-1:1,true);}
        else if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();onChange(picked.filter(value=>value!==id));}
      }}>{tiles[id]}</button>;
  }
  return <div ref={box} className="sentence-blocks">
    <section className={'sentence-answer-area'+(drag?.drop?.area==='answer'&&drag.drop.target===undefined?' drop-tray':'')}>
      <div className="sentence-answer-label"><strong>Your answer</strong><div className="sentence-answer-actions">
        <small>{picked.length} / {tiles.length} {tiles.some(t=>t.includes(' '))?'groups':'words'}</small>
        <button type="button" className="button subtle compact sentence-clear" aria-label="Clear all" disabled={disabled||!picked.length} onClick={()=>onChange([])}><Trash2 size={16}/> Clear</button>
      </div></div>
      <div className="sentence-tray sentence-answer" role="group" aria-label="Your sentence">
        {picked.length?picked.map((id,index)=>tile(id,true,index)):<span className="muted">{enabled?'Tap or drag words here.':'Play the sentence to begin.'}</span>}
      </div>
      {selectedPosition>=0&&<div className="sentence-selection" role="group" aria-label="Selected word controls">
        <strong className="sentence-selected-word" aria-live="polite">{tiles[selected!]}</strong>
        <div className="sentence-move-actions">
          <button type="button" className="button secondary compact" aria-label="Move selected word left" disabled={disabled||selectedPosition===0} onClick={()=>moveWord(selected!,-1)}><ArrowLeft size={18}/></button>
          <button type="button" className="button secondary compact" aria-label="Move selected word right" disabled={disabled||selectedPosition===picked.length-1} onClick={()=>moveWord(selected!,1)}><ArrowRight size={18}/></button>
          <button type="button" className="button secondary compact" aria-label="Return selected word to bank" disabled={disabled} onClick={()=>onChange(picked.filter(id=>id!==selected))}><Minus size={18}/></button>
        </div>
      </div>}
    </section>
    <section className={'sentence-bank'+(drag?.drop?.area==='bank'?' drop-tray':'')}>
      <h3>Word bank</h3>
      <div className="sentence-tray" role="group" aria-label="Word bank">
        {order.filter(id=>!picked.includes(id)).map(id=>tile(id,false))}
        {picked.length===tiles.length&&<small className="muted">All words placed.</small>}
      </div>
    </section>
    {drag&&<div className="sentence-drag-preview" aria-hidden="true" style={{left:drag.x,top:drag.y}}>{tiles[drag.id]}</div>}
  </div>;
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

type Outcome = Pick<SentenceReview, 'sentenceId' | 'rating'>;
type Scheduled = Candidate & { sentenceId: string };
type Attempt = { slowed?: boolean; id?: string; written?: boolean; picked: number[]; past?: number[][]; future?: number[][]; misses: number; hint: boolean; blockHint?: boolean; done: boolean; guided: boolean; seed: number };
function initialAttempt(): Attempt {
  return { id: crypto.randomUUID(), picked: [], misses: 0, hint: false, done: false, guided: false, seed: Math.floor(Math.random() * 2 ** 32) };
}
export function SentenceBuilder({ candidate, onNext, onSkip, onSentenceComplete, sentenceId }: { sentenceId?: string; candidate: Candidate; onNext: () => void; onSkip: () => void; onSentenceComplete?: (id: string, result?: Outcome) => Promise<void> }) {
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
  const [speakAlong,setSpeakAlong]=useState(false);
  const [selected,setSelected]=useState<number>();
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
  const past=attempt.past??[];
  const future=attempt.future??[];
  function changeBlocks(picked:number[],selection?:number) {
    if(attempt.done||saving.current)return;
    setSelected(selection);
    if(picked.length===attempt.picked.length&&picked.every((v,i)=>v===attempt.picked[i]))return;
    setChecked(false);
    update({picked,past:[...past.slice(-49),attempt.picked],future:[]});
  }
  function undo(){
    if(!past.length||saving.current)return;
    setChecked(false);setSelected(undefined);
    update({picked:past.at(-1)!,past:past.slice(0,-1),future:[...future,attempt.picked]});
  }
  function redo(){
    if(!future.length||saving.current)return;
    setChecked(false);setSelected(undefined);
    update({picked:future.at(-1)!,past:[...past.slice(-49),attempt.picked],future:future.slice(0,-1)});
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
  const enabled = played || failed || Boolean(attempt.written);
  const audio = (label:string, practice = false) => <AudioButton key={practice?'speak':'meaning'} sense={entry.id} locale={locale}
    kind="example" initialRate={1} speakerChoice={practice} id={entry.media.example_audio} text={example.sentence} label={label}
    onSlow={!attempt.done?()=>{if(!attempt.slowed)update({slowed:true})}:undefined}
    onFailure={!attempt.done?audioFailed:undefined} onPlayback={!attempt.done?audioPlayed:undefined}/>;
  if(attempt.done)return <article className="panel sentence-builder sentence-complete" data-mode="blocks">
    {speakAlong?<><header className="sentence-result-heading">
      <button className="button subtle compact" onClick={()=>setSpeakAlong(false)}><ArrowLeft size={17}/> Back to meaning</button>
      <h2>Speak along</h2><p className="muted">Listen to the speaker, then say the whole sentence.</p>
    </header>
    <div className="sentence-meaning"><p lang={locale} className="sentence-reference">{example.sentence}</p><p className="muted">{example.translation}</p></div>
    <section className="sentence-speaking-panel">
      <div className="sentence-reference-row"><div><strong>Reference recording</strong><small>{locale==='pt-BR'?'Brazilian Portuguese':'European Portuguese'}</small></div>{audio('Listen',true)}</div>
      <LocalRecording reference={example.sentence} practice/>
    </section></>:<>
    <header className="sentence-result-heading">
      <div className="sentence-success"><Check size={18}/>{attempt.misses||attempt.hint||attempt.guided||attempt.written||failed?'Practice complete':'Correct order!'}</div>
      <h2>You understood it.</h2>
    </header>
    <section className="sentence-meaning"><small>Meaning in English</small><h2>{example.translation}</h2></section>
    <div className="sentence-source"><div><p lang={locale}>{example.sentence}</p><small className="muted">{locale==='pt-BR'?'Brazilian Portuguese':'European Portuguese'}</small></div></div>
    <div className="sentence-replay">{audio('Play sentence')}</div>
    <p className="sentence-vocab muted"><strong lang={locale}>{entry.lemma}</strong> · {entry.gloss}</p>
    <button className="sentence-speak-cta" onClick={()=>setSpeakAlong(true)}><span className="sentence-speak-icon"><Mic size={19}/></span><span><strong>Speak along</strong><small>Listen, repeat and compare your pronunciation.</small></span><ChevronRight size={18}/></button>
    </>}
    <div className="sentence-footer"><small className="muted">{speakAlong?'Optional practice':'Sentence saved'}</small><button className="button primary" onClick={onNext}>Next sentence <ArrowRight size={18}/></button></div>
  </article>;
  return <article className="panel sentence-builder sentence-build" data-mode="blocks">
    <header className="sentence-result-heading"><div className="practice-cue"><ExerciseCue mode="blocks"/><small className="exercise-locale">{locale==='pt-BR'?'Brazilian Portuguese':'European Portuguese'}{attempt.guided&&' · Word groups'}</small></div><h2>Build what you hear</h2></header>
    <div className="sentence-audio-panel">{audio('Play sentence')}</div>
    {(failed||attempt.written) && <div className="example-box" role="status">Recording unavailable. You can practise from the written sentence instead.<p lang={locale}>{example.sentence}</p></div>}
    <div lang={locale}><WordBlocks tiles={tiles} order={order} picked={attempt.picked} selected={selected} wrong={checked?mismatch:-1}
      enabled={enabled} disabled={busy} onSelect={setSelected} onChange={changeBlocks}/></div>
    <div aria-live="polite" className="sentence-feedback">
      {saveError&&<p role="alert">{saveError}</p>}
      {checked&&mismatch>=0&&<p className="message">Almost. Move the highlighted block to fix the order.</p>}
      {attempt.blockHint&&<p className="hint-copy">Next block · {tiles[mismatch>=0?mismatch:attempt.picked.length]}</p>}
      {attempt.hint&&<div className="example-box">{example.translation}</div>}
    </div>
    {!attempt.guided&&attempt.misses>0&&<button className="button secondary compact" disabled={busy} onClick={()=>{setChecked(false);setSelected(undefined);update({guided:true,picked:[],past:[],future:[],hint:false,blockHint:false});}}>Try word groups</button>}
    <div className="sentence-footer"><div className="sentence-aux-actions">
      <button type="button" className="button subtle compact sentence-history-action" aria-label="Undo" disabled={busy||!past.length} onClick={undo}><Undo2 size={19}/></button>
      <button type="button" className="button subtle compact sentence-history-action" aria-label="Redo" disabled={busy||!future.length} onClick={redo}><Redo2 size={19}/></button>
      <button className="button subtle compact" disabled={busy||attempt.blockHint} onClick={()=>update({hint:true,blockHint:attempt.hint})}><Lightbulb size={16}/>{attempt.hint?'Next block':'Show hint'}</button>
      <button className="button subtle compact" disabled={busy} onClick={onSkip}>Skip</button>
    </div><button className="button primary" disabled={busy||!enabled||attempt.picked.length!==tiles.length} onClick={check}>Check answer <ArrowRight size={17}/></button></div>
  </article>;
}

export function SentencePractice({ snapshot, now, onSentenceComplete }: {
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
    const starter=snapshot.packs.find(p=>p.id==='public-foundations');
    if(starter && (ids.size<10 || candidates.length < (snapshot.config.dailySentences ?? 3))) {
      const initial=new Set(starter.entries.slice(0,10).map(e=>e.id));
      candidates.push(...sentenceCandidates([starter],initial));
    }
    void Promise.all(candidates.map(async candidate => {
      const { pack, entry } = candidate;
      const locale = pack.sourceAudioLocales?.[entry.id] ?? entry.locale;
      const sentenceId = await sentenceIdentity(locale,sentenceWords(entry.example!.sentence));
      return { ...candidate, sentenceId };
    })).then(items => {
      if (!cancelled) { setPool(items); setError(false); }
    }).catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [snapshot.packs, snapshot.introductions, snapshot.progress, snapshot.config.dailySentences, refresh]);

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
      <SentenceBuilder key={active.key} candidate={active} sentenceId={active.sentenceId}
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
