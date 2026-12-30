import { AnswerField, DialectFlag, expectedDialect, ExerciseCue, exerciseMode, useLanguageRetry } from './exercise-cue';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronLeft, Mic, Headphones, Pause, X, Lightbulb, Focus, Clock, Eye, StepForward } from 'lucide-react';
import { Rating, type Grade } from 'ts-fsrs';
import { cardHints } from './card-hints';
import { advanceSession, saveDraft, submitAnswer, useCardHint, skipReview } from './db';
import { AssetImage, AudioButton, localeVoice } from './media';
import type { Pack } from './pack';
import { useStudyDatabase } from './study-database-context';
import { imageForEntry, isEnglishAnswer, isListeningMeaning, isListeningSkill, isProduction, isPronunciation, isSelfAssessment, isSentenceListening, mixedReviewId, type Session } from './study';

const ratingOptions = [
  [Rating.Again, 'Again'],
  [Rating.Hard, 'Hard'],
  [Rating.Good, 'Good'],
  [Rating.Easy, 'Easy'],
] as const;

export function SessionView({ session, pack, voices, busy, perform, performReview, onBack, onFinish, hint, saved, onToggle }: {
  saved: boolean; onToggle: () => void;
  hint?: string; session: Session; pack: Pack; voices: SpeechSynthesisVoice[]; busy: boolean;
  perform: (action: () => Promise<void>) => void; performReview: (action: () => Promise<void>) => void; onBack: () => void; onFinish: () => void | Promise<void>;
}) {
  const database = useStudyDatabase();
  const { cursor, feedback, sessionId } = session;
  const prompt = session.prompts[cursor];
  const entry = pack.entries.find(({ id }) => id === prompt.entryId);
  const guard = useLanguageRetry(prompt, entry);
  const level = session.hintLevel ?? 0;
  const { hints, distractor } = entry ? cardHints(entry, prompt) : { hints: [] };
  const eliminated = level >= 2 ? distractor : undefined;
  const mode = exerciseMode(prompt);
  const illustration = entry ? imageForEntry(entry) : undefined;
  const [answer, setAnswer] = useState(session.draft);
  const [draftError, setDraftError] = useState('');
  const draftWrite = useRef(0);
  const [rating, setRating] = useState<Grade | undefined>(feedback?.rating);
  const [audioFailed, setAudioFailed] = useState(false);
  const [heard, setHeard] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const promptHeading = useRef<HTMLHeadingElement>(null);
  const onAudioFailure = useCallback(() => setAudioFailed(true), []);
  const onPlayback = useCallback(() => { setHeard(true); setAudioFailed(false); }, []);
  const voice = pack.kind === 'practice' ? localeVoice(voices, prompt.locale) : undefined;
  useEffect(() => {
    promptHeading.current?.focus({ preventScroll: true });
  }, []);

  function updateDraft(value: string) {
    setAnswer(value);
    const write = ++draftWrite.current;
    void saveDraft(sessionId, cursor, value, database).then(() => {
      if (draftWrite.current === write) setDraftError('');
    }).catch(() => {
      if (draftWrite.current === write) setDraftError('Your draft couldn’t be saved. Check your answer to retry.');
    });
  }

  function next(skipListening = false, deferExercise = false) {
    performReview(async () => {
      const result = await advanceSession(sessionId, cursor, {
        rating, skipListening, deferExercise, practiceAudio: Boolean(localeVoice(voices, pack.locale)),
      }, new Date(), database);
      if (result === 'finished') await onFinish();
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (guard.intercept(answer)) return;
    perform(async () => { await submitAnswer(sessionId, cursor, answer, new Date(), database); });
  }

  const intro = prompt.skill === 'introduce';
  const self = isSelfAssessment(prompt.skill);
  const pronunciation = isPronunciation(prompt.skill);
  const sentenceListening = isSentenceListening(prompt.skill);
  const listening = isListeningSkill(prompt.skill);
  const picture = prompt.format === 'picture';
  const audioReady = !listening || Boolean(heard);
  const title = intro ? prompt.cue
    : pronunciation ? prompt.format === 'shadowing' ? 'Match the rhythm' : 'Say it aloud'
    : sentenceListening ? 'Understand the sentence'
    : prompt.skill === 'sentence-production' ? 'Make your own sentence'
    : picture ? 'Name the picture'
    : prompt.format === 'picture-recognition' ? 'Choose the picture'
    : prompt.format === 'definition' ? 'Find the Portuguese word'
    : prompt.format === 'situation' ? 'Recall the expression'
    : prompt.format === 'collocation' ? 'Complete the expression'
    : prompt.format === 'grammar' ? 'Supply the correct form'
    : prompt.format === 'spelling' ? 'Choose the correct spelling'
    : listening ? isListeningMeaning(prompt.skill) ? prompt.reference ? 'What does it mean here?' : 'What does it mean?' : 'What did you hear?'
    : prompt.skill === 'meaning' ? prompt.reference ? 'Recall the meaning in context' : prompt.choices ? 'Choose the meaning' : 'Recall the meaning'
    : prompt.skill === 'context' ? 'Fill in the missing word' : 'Recall in Portuguese';
  const variant = intro ? 'intro' : listening ? 'listening' : picture ? 'picture' : isProduction(prompt.skill) || self ? 'production' : 'reading';
  const visibleCue = !intro && !listening && !picture;

  function assess(value: Grade) {
    perform(async () => { await submitAnswer(sessionId, cursor, answer, new Date(), database, false, value); });
  }

  const missed = feedback?.result === 'incorrect';
  const saveLabel = saved ? 'In Deep Dive · Undo' : 'Add to Deep Dive';
  function skip() {
    performReview(async () => {
      if (await skipReview(sessionId, cursor, new Date(), database) === 'finished') await onFinish();
    });
  }
  const saveButton = <button className="button subtle" type="button" aria-pressed={saved}
    aria-label={saveLabel} disabled={busy} onClick={onToggle}>
    {saved ? <Check size={17}/> : <Focus size={17}/>}
    {saved ? 'Saved · Undo' : session.type === 'review' ? 'Deep Dive' : 'Add to Deep Dive'}
  </button>;
  const skipButton = session.type === 'review' && <button className="button subtle" type="button"
    disabled={busy} onClick={skip}><Clock size={17}/>Skip for now</button>;
  const assistance = <>
    {level > 0 && <div className="hint-copy" role="status">{hints.slice(0, level).map(text => <p key={text}>{text}</p>)}
      <small>Assisted recall · This card will come back sooner.</small></div>}
    <div className="recall-tools">
      {level < hints.length && <button className="button subtle" type="button" disabled={busy || !audioReady}
        onClick={() => perform(async () => {
          if (level === 1 && distractor && answer === distractor) updateDraft('');
          await useCardHint(sessionId, cursor, database);
        })}><Lightbulb size={17}/>{level ? 'Another hint' : 'Hint'}</button>}
      {!self && <button type="button" className="button subtle" disabled={busy || !audioReady} aria-label="Reveal answer"
        onClick={() => perform(async () => { await submitAnswer(sessionId, cursor, '', new Date(), database, true); })}>
        <Eye size={17}/>Reveal</button>}
    </div>
  </>;
  return <div className="session-container">
    <header className="session-header">
      <button className="button subtle back-link" type="button" onClick={onBack}>
        <ChevronLeft size={18} aria-hidden="true" /> Today
      </button>
      <span className="round-title">{pack.title}</span>
      <span className="muted small">{cursor + 1} of {session.prompts.length}</span>
    </header>
    <span className="sr-only">{session.id === mixedReviewId ? 'Review · all collections' : session.type === 'learn' ? 'Learn' : 'Review'}</span>
    <progress max={session.prompts.length} value={cursor} aria-label="Session progress" />
    <article data-mode={mode} className={`panel session-panel study-card study-card-${variant}`}>
      <div className="study-stage">
      <ExerciseCue mode={mode}/>
      {!listening && !expectedDialect(entry, prompt) && <small className="exercise-locale">{prompt.locale}</small>}
      <h1 ref={promptHeading} tabIndex={-1} className={intro ? 'study-term' : undefined}
        lang={intro ? prompt.locale : undefined}>{title}</h1>
      {intro && entry && <div className="study-introduction">
        {illustration && <AssetImage id={illustration} label={entry.gloss} />}
        <div className="study-intro-details">
        <p className="session-gloss">{entry.gloss} <span>· {entry.pos.toLowerCase()}</span></p>
        {prompt.reference && <p className="muted">In the example, <b lang={prompt.locale}>{prompt.reference}</b> means <b>{prompt.answers[0]}</b>.</p>}
        {pack.sourceContexts?.[entry.id] && <blockquote className="example-box" lang={pack.locale}>
          {pack.sourceContexts[entry.id].text}
        </blockquote>}
        {entry.pronunciation && <p className="ipa">{entry.pronunciation.ipa}</p>}
        {entry.example && <div className="example-box">
          <p lang={pack.sourceAudioLocales?.[entry.id] ?? entry.locale}>{entry.example.sentence}</p>
          <span>{entry.example.translation}</span>
        </div>}
        <AudioButton sense={entry.id} locale={pack.sourceAudioLocales?.[entry.id] ?? entry.locale} kind="word" id={entry.media.word_audio} text={entry.lemma} label="Play word" voice={voice} />
        {(entry.media.example_audio || voice) && entry.example && <AudioButton sense={entry.id} locale={pack.sourceAudioLocales?.[entry.id] ?? entry.locale} kind="example"
          id={entry.media.example_audio} text={entry.example.sentence} label="Play example" voice={voice} />}
        </div></div>}
      {listening && <AudioButton sense={prompt.entryId} locale={prompt.locale} kind={prompt.audio === entry?.media.example_audio ? 'example' : 'word'} id={prompt.audio} text={prompt.cue} label="Play audio" slowHint={level > 0} voice={voice}
        onFailure={onAudioFailure} onPlayback={onPlayback} />}
      {listening && <small className="exercise-locale">Audio · {prompt.locale === 'pt-BR' ? 'Brazilian Portuguese' : 'European Portuguese'}</small>}
      {picture && prompt.image && <AssetImage id={prompt.image} label="Vocabulary illustration" />}
      {visibleCue && <p className={prompt.skill === 'context' || prompt.format === 'grammar' || prompt.skill === 'meaning' && prompt.reference ? 'prompt-word context-cue' : 'prompt-word'}
        lang={prompt.format === 'definition' || prompt.format === 'grammar' || pronunciation || prompt.skill === 'sentence-production' ? prompt.locale : isProduction(prompt.skill) ? 'en' : prompt.locale}>{prompt.cue}</p>}
      {prompt.supporting && !guard.direction && !intro && <p className="muted">{prompt.supporting}</p>}
      {pronunciation && <AudioButton sense={prompt.entryId} locale={prompt.locale} kind={prompt.audio === entry?.media.example_audio ? 'example' : 'word'} id={prompt.audio} text={prompt.cue} label="Listen to reference" voice={voice}
        onFailure={onAudioFailure} onPlayback={onPlayback} />}
      {!feedback && !intro && (listening || pronunciation) && <div className="stage-defer">
        {audioFailed && <small role="status">Audio unavailable</small>}
        <button className="button subtle" type="button" disabled={busy} onClick={() => next(listening, pronunciation)}>
          <StepForward size={17} aria-hidden="true"/>Defer audio
        </button>
      </div>}
      {!intro && !feedback && !listening && !pronunciation && (self || picture || prompt.format === 'picture-recognition') &&
        <button className="button subtle stage-defer-action" type="button" disabled={busy} onClick={() => next(false, true)}>
          <StepForward size={17} aria-hidden="true"/>{self ? 'Defer exercise' : 'Defer picture'}
        </button>}
      </div>
      {!intro && !feedback && !self && <form onSubmit={submit} className="answer-form">
        {prompt.choices ? <fieldset className={prompt.imageChoices ? 'choices image-choices' : 'choices'} disabled={busy || !audioReady}>
          <legend className={expectedDialect(entry, prompt) ? "dialect-choice-legend" : "sr-only"}>Choose an answer <DialectFlag entry={entry} prompt={prompt}/></legend>
          {prompt.choices.filter(choice => choice !== eliminated).map((choice) => <label className={answer === choice ? 'selected-choice' : ''} key={choice}>
            <input type="radio" name="answer" value={choice} checked={answer === choice} onChange={(event) => {
              updateDraft(event.target.value);
            }} />
            {prompt.imageChoices ? <AssetImage id={prompt.imageChoices.find(({ label }) => label === choice)!.image} label={choice} /> : choice}
          </label>)}
        </fieldset> : <AnswerField entry={entry} prompt={prompt} value={answer} guard={guard} disabled={busy || !audioReady} onChange={updateDraft}/>}
        {assistance}
        <button type="submit" className="button primary study-check" disabled={!answer.trim() || busy || !audioReady}>Check answer</button>
      </form>}
      {self && !feedback && <div className="self-assessment">
        <p>{pronunciation ? 'Listen, say it aloud, and compare your rhythm and sounds.'
          : sentenceListening ? 'Listen to the complete sentence and think of its meaning before revealing it.'
          : 'Say or write a complete sentence using this word. Then compare with an original example.'}</p>
        {pronunciation && <><DialectFlag entry={entry} prompt={prompt}/><LocalRecording /></>}
        {prompt.skill === 'sentence-production' && <label className="input-label"><span className="sentence-answer-label">Your sentence (optional) <DialectFlag entry={entry} prompt={prompt}/></span>
          <textarea value={answer} maxLength={500} rows={3} lang={prompt.locale} onChange={(event) => {
            updateDraft(event.target.value);
          }} />
        </label>}
        {!revealed && assistance}
        {!revealed ? <button className="button primary study-check" type="button" disabled={busy || (listening && !heard)}
          onClick={() => setRevealed(true)}>Show reference</button> : <>
          <div className="study-reference"><span className="muted small">Reference</span>
            {prompt.reference && sentenceListening && <p lang={prompt.locale}>{prompt.reference}</p>}
            <strong lang={sentenceListening ? 'en' : prompt.locale}>{prompt.answers[0]}</strong>
            {prompt.reference && !sentenceListening && <p className="muted">{prompt.reference}</p>}
          </div>
          <fieldset className="rating-options"><legend>How did you do? Self-assessment</legend>
            {ratingOptions.filter(([value]) => !level || value <= Rating.Hard).map(([value, label]) => <button key={value} type="button" disabled={busy}
              className="button secondary" onClick={() => assess(value)}>{label}</button>)}
          </fieldset>
        </>}
      </div>}
      {draftError && !feedback && <div role="alert" className="feedback incorrect">{draftError}</div>}
      {feedback && <>
        <div role="status" className={`feedback ${feedback.result}`}>
          {feedback.selfAssessed || feedback.result === 'correct' ? <Check size={19} /> : <X size={19} />}
          <div><strong>{feedback.selfAssessed ? 'Self-assessment recorded' : feedback.result === 'correct' ? level ? 'Correct with a hint' : feedback.assisted ? 'Correct with choices' : 'Correct' : feedback.result === 'near_miss' ? 'Check the accents' : 'Try this answer'}</strong>
            <span lang={isEnglishAnswer(prompt.skill) ? 'en' : prompt.locale}>{prompt.answers[0]}</span></div>
        </div>
        {hint && feedback.result !== 'correct' && <p className="tuition-note answer-hint">{hint}</p>}
        {isListeningMeaning(prompt.skill) && <p className="muted" lang={prompt.locale}>{prompt.cue}</p>}
        {!feedback.selfAssessed && feedback.result !== 'incorrect' && <fieldset className="rating-options">
          <legend>How well did you remember?</legend>
          {ratingOptions.filter(([value]) => (feedback.result === 'correct' && !feedback.assisted) || value <= Rating.Hard).map(([value, label]) => (
            <button type="button" className="button secondary compact" key={value}
              aria-pressed={(rating ?? feedback.rating) === value} onClick={() => setRating(value)}>{label}</button>
          ))}
        </fieldset>}
      </>}
      {missed && <div className="recall-tools missed-tools">{saveButton}{skipButton}</div>}
      {(intro || feedback) && <button type="button" className="button primary study-check" disabled={busy} onClick={() => next()}>
        {cursor + 1 === session.prompts.length ? 'Finish session' : 'Continue'}
      </button>}
    </article>
  </div>;
}

export function LocalRecording({reference, practice = false}:{reference?:string; practice?:boolean} = {}) {
  const blob = useRef<Blob | undefined>(undefined);
  const [analysing,setAnalysing] = useState(false);
  async function compare() {
    if (!blob.current || !reference) return;
    setAnalysing(true);
    try {
      const { importRecording } = await import('./source-audio');
      const file = new File([blob.current],'voice',{type:blob.current.type});
      const result = await importRecording(file,setMessage);
      const heard = result.segments.map(segment=>segment.text).join(' ');
      const tokens = (text:string) => text.toLocaleLowerCase('pt').normalize('NFC').match(/\p{L}+/gu) ?? [];
      const remaining = Array.from(tokens(heard));
      const missed = tokens(reference).filter(word=>{
        const i = remaining.indexOf(word);
        if (i<0) return true;
        remaining.splice(i,1);
        return false;
      });
      setMessage('Heard “'+heard+'”'+(missed.length ? ' · Listen again for '+missed.join(', ') : ''));
    } catch { setMessage('Speech recognition unavailable. Play back your recording to compare.'); }
    finally { setAnalysing(false); }
  }
  const recorder = useRef<MediaRecorder | undefined>(undefined);
  const stream = useRef<MediaStream | undefined>(undefined);
  const urlRef = useRef<string | undefined>(undefined);
  const active = useRef(true);
  const [recording, setRecording] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const [url, setUrl] = useState<string>();
  const playback = useRef<HTMLAudioElement>(null);
  const [playing,setPlaying]=useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      window.clearTimeout(timer.current);
      if (recorder.current?.state === 'recording') recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return practice ? <p className="muted small">Microphone recording is unavailable on this device. You can still practise aloud.</p> : null;
  async function toggle() {
    if (recorder.current?.state === 'recording') { recorder.current.stop(); return; }
    if (requesting) return;
    setRequesting(true);
    try {
      document.querySelectorAll('audio').forEach(player=>player.pause());
      window.speechSynthesis?.cancel();
      const audio = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active.current) { audio.getTracks().forEach((track) => track.stop()); return; }
      stream.current = audio;
      const capture = new MediaRecorder(audio);
      recorder.current = capture;
      const chunks: Blob[] = [];
      capture.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      capture.onstop = () => {
        window.clearTimeout(timer.current);
        audio.getTracks().forEach((track) => track.stop());
        if (!active.current) return;
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        blob.current = new Blob(chunks, { type: capture.mimeType });
        urlRef.current = URL.createObjectURL(blob.current);
        setUrl(urlRef.current);
        setRecording(false);
      };
      capture.start();
      timer.current = window.setTimeout(() => { if (capture.state === 'recording') capture.stop(); }, 30000);
      setRecording(true);
      setMessage('');
    } catch {
      stream.current?.getTracks().forEach((track) => track.stop());
      if (active.current) setMessage('Microphone unavailable. You can still practise aloud.');
    }
    finally { if (active.current) setRequesting(false); }
  }
  return <div className={'recording-controls'+(practice?' practice-recording':'')}>
    {practice&&<div className="recording-caption"><strong>Your recording</strong><small>{recording?'Recording…':url?'Ready to compare':'Record when you’re ready'}</small></div>}
    <button className={practice? "button primary compact":"button secondary compact"} type="button" disabled={requesting || analysing} onClick={() => void toggle()}><Mic size={16} />{recording ? 'Stop recording' : 'Record yourself'}</button>
    {url && !recording && <audio ref={playback} src={url} controls={!practice} hidden={practice} onPause={()=>setPlaying(false)} onEnded={()=>setPlaying(false)} onPlay={event=>{
      setPlaying(true);
      const current = event.currentTarget;
      document.querySelectorAll('audio').forEach(audio=>{ if (audio!==current) audio.pause(); });
    }}/>}
    {practice&&url&&!recording&&<button className="button secondary" type="button" onClick={()=>{const audio=playback.current;if(!audio)return;if(audio.paused)void audio.play().catch(()=>setMessage('Playback unavailable. Record again to retry.'));else audio.pause();}}>{playing?<Pause size={17}/>:<Headphones size={17}/>} {playing?'Pause recording':'Hear yourself'}</button>}
    {url && reference && !recording && <button className="button subtle compact" type="button" disabled={analysing}
      onClick={()=>void compare()}>Check words on device</button>}
    {message && <small className="muted" role="status">{message}</small>}
    <small className="muted">Recording stays on this device for this card.</small>
  </div>;
}
