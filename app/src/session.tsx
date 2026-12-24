import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpen, Check, ChevronLeft, Ear, ImageIcon, Mic, PencilLine, Sparkles, X } from 'lucide-react';
import { Rating, type Grade } from 'ts-fsrs';
import { advanceSession, saveDraft, submitAnswer } from './db';
import { AssetImage, AudioButton, localeVoice } from './media';
import type { Pack } from './pack';
import { useStudyDatabase } from './study-database-context';
import { imageForEntry, isEnglishAnswer, isListeningMeaning, isListeningSkill, isProduction, isPronunciation, isSelfAssessment, isSentenceListening, mixedReviewId, skillLabels, type Session } from './study';

const ratingOptions = [
  [Rating.Again, 'Again'],
  [Rating.Hard, 'Hard'],
  [Rating.Good, 'Good'],
  [Rating.Easy, 'Easy'],
] as const;

export function SessionView({ session, pack, voices, busy, perform, performReview, onBack, onFinish, hint }: {
  hint?: string; session: Session; pack: Pack; voices: SpeechSynthesisVoice[]; busy: boolean;
  perform: (action: () => Promise<void>) => void; performReview: (action: () => Promise<void>) => void; onBack: () => void; onFinish: () => void | Promise<void>;
}) {
  const database = useStudyDatabase();
  const { cursor, feedback, sessionId } = session;
  const prompt = session.prompts[cursor];
  const entry = pack.entries.find(({ id }) => id === prompt.entryId);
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
  const onPlayback = useCallback(() => setHeard(true), []);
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
    : listening ? isListeningMeaning(prompt.skill) ? prompt.reference ? 'Listen for the meaning in context' : 'Listen and give the meaning' : 'Listen and type in Portuguese'
    : prompt.skill === 'meaning' ? prompt.reference ? 'Recall the meaning in context' : prompt.choices ? 'Choose the meaning' : 'Recall the meaning'
    : prompt.skill === 'context' ? 'Fill in the missing word' : 'Recall in Portuguese';
  const Icon = intro ? BookOpen : pronunciation ? Mic : listening ? Ear : picture ? ImageIcon : self ? Sparkles : PencilLine;
  const variant = intro ? 'intro' : listening ? 'listening' : picture ? 'picture' : isProduction(prompt.skill) || self ? 'production' : 'reading';
  const visibleCue = !intro && !listening && !picture;

  function assess(value: Grade) {
    perform(async () => { await submitAnswer(sessionId, cursor, answer, new Date(), database, false, value); });
  }

  return <div className="session-container">
    <header className="session-header">
      <button className="button subtle back-link" type="button" onClick={onBack}>
        <ChevronLeft size={18} aria-hidden="true" /> Today
      </button>
      <span className="muted small">{session.id === mixedReviewId ? 'Review · all collections' : session.type === 'learn' ? 'Learn' : 'Review'}</span>
    </header>
    <div className="session-progress">
      <span>{pack.title}</span>
      <span>{cursor + 1} of {session.prompts.length}</span>
    </div>
    <progress max={session.prompts.length} value={cursor} aria-label="Session progress" />
    <article className={`panel session-panel study-card study-card-${variant}`}>
      <div className="study-stage">
      <div className="prompt-icon"><Icon size={18} aria-hidden="true" /> <span>{skillLabels[prompt.skill]} · {prompt.locale}</span></div>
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
        <AudioButton id={entry.media.word_audio} text={entry.lemma} label="Play word" voice={voice} />
        {(entry.media.example_audio || voice) && entry.example && <AudioButton
          id={entry.media.example_audio} text={entry.example.sentence} label="Play example" voice={voice} />}
        </div></div>}
      {listening && <AudioButton id={prompt.audio} text={prompt.cue} label="Play audio" voice={voice}
        onFailure={onAudioFailure} onPlayback={onPlayback} />}
      {picture && prompt.image && <AssetImage id={prompt.image} label="Vocabulary illustration" />}
      {visibleCue && <p className={prompt.skill === 'context' || prompt.format === 'grammar' || prompt.skill === 'meaning' && prompt.reference ? 'prompt-word context-cue' : 'prompt-word'}
        lang={prompt.format === 'definition' || prompt.format === 'grammar' || pronunciation || prompt.skill === 'sentence-production' ? prompt.locale : isProduction(prompt.skill) ? 'en' : prompt.locale}>{prompt.cue}</p>}
      {prompt.supporting && !intro && <p className="muted">{prompt.supporting}</p>}
      {pronunciation && <AudioButton id={prompt.audio} text={prompt.cue} label="Listen to reference" voice={voice}
        onFailure={onAudioFailure} onPlayback={onPlayback} />}
      </div>
      {!intro && !feedback && !self && <form onSubmit={submit} className="answer-form">
        {prompt.choices ? <fieldset className={prompt.imageChoices ? 'choices image-choices' : 'choices'} disabled={busy || !audioReady}>
          <legend className="sr-only">Choose an answer</legend>
          {prompt.choices.map((choice) => <label className={answer === choice ? 'selected-choice' : ''} key={choice}>
            <input type="radio" name="answer" value={choice} checked={answer === choice} onChange={(event) => {
              updateDraft(event.target.value);
            }} />
            {prompt.imageChoices ? <AssetImage id={prompt.imageChoices.find(({ label }) => label === choice)!.image} label={choice} /> : choice}
          </label>)}
        </fieldset> : <label className="input-label">Your answer
          <input value={answer} type="text" maxLength={500}
            lang={isEnglishAnswer(prompt.skill) ? 'en' : prompt.locale} autoCapitalize="none" spellCheck={false}
            disabled={busy || !audioReady} onChange={(event) => {
              updateDraft(event.target.value);
            }} />
        </label>}
        <button type="submit" className="button primary study-check" disabled={!answer.trim() || busy || !audioReady}>Check answer</button>
        <button type="button" className="button subtle" disabled={busy || !audioReady}
          onClick={() => perform(async () => { await submitAnswer(sessionId, cursor, '', new Date(), database, true); })}>Reveal answer</button>
        {(picture || prompt.format === 'picture-recognition') && <button type="button" className="button subtle" disabled={busy} onClick={() => next(false, true)}>Defer picture</button>}
        {listening && <button type="button" className="button subtle" disabled={busy}
          onClick={() => next(true)}>{audioFailed ? 'Skip unavailable audio' : 'Defer audio'}</button>}
      </form>}
      {self && !feedback && <div className="self-assessment">
        <p>{pronunciation ? 'Listen, say it aloud, and compare your rhythm and sounds.'
          : sentenceListening ? 'Listen to the complete sentence and think of its meaning before revealing it.'
          : 'Say or write a complete sentence using this word. Then compare with an original example.'}</p>
        {pronunciation && <LocalRecording />}
        {prompt.skill === 'sentence-production' && <label className="input-label">Your sentence (optional)
          <textarea value={answer} maxLength={500} rows={3} lang={prompt.locale} onChange={(event) => {
            updateDraft(event.target.value);
          }} />
        </label>}
        {!revealed ? <button className="button primary study-check" type="button" disabled={busy || (listening && !heard)}
          onClick={() => setRevealed(true)}>Show reference</button> : <>
          <div className="study-reference"><span className="muted small">Reference</span>
            {prompt.reference && sentenceListening && <p lang={prompt.locale}>{prompt.reference}</p>}
            <strong lang={sentenceListening ? 'en' : prompt.locale}>{prompt.answers[0]}</strong>
            {prompt.reference && !sentenceListening && <p className="muted">{prompt.reference}</p>}
          </div>
          <fieldset className="rating-options"><legend>How did you do? Self-assessment</legend>
            {ratingOptions.map(([value, label]) => <button key={value} type="button" disabled={busy}
              className="button secondary" onClick={() => assess(value)}>{label}</button>)}
          </fieldset>
        </>}
        <button className="button subtle" disabled={busy} type="button" onClick={() => next(false, true)}>Defer exercise</button>
      </div>}
      {draftError && !feedback && <div role="alert" className="feedback incorrect">{draftError}</div>}
      {feedback && <>
        <div role="status" className={`feedback ${feedback.result}`}>
          {feedback.selfAssessed || feedback.result === 'correct' ? <Check size={19} /> : <X size={19} />}
          <div><strong>{feedback.selfAssessed ? 'Self-assessment recorded' : feedback.result === 'correct' ? feedback.assisted ? 'Correct with choices' : 'Correct' : feedback.result === 'near_miss' ? 'Check the accents' : 'Try this answer'}</strong>
            <span lang={isEnglishAnswer(prompt.skill) ? 'en' : prompt.locale}>{prompt.answers[0]}</span></div>
        </div>
        {hint && feedback.result !== 'correct' && <p className="tuition-note">{hint}</p>}
        {isListeningMeaning(prompt.skill) && <p className="muted" lang={prompt.locale}>{prompt.cue}</p>}
        {!feedback.selfAssessed && feedback.result !== 'incorrect' && <fieldset className="rating-options">
          <legend>How well did you remember?</legend>
          {ratingOptions.filter(([value]) => (feedback.result === 'correct' && !feedback.assisted) || value <= Rating.Hard).map(([value, label]) => (
            <button type="button" className="button secondary compact" key={value}
              aria-pressed={(rating ?? feedback.rating) === value} onClick={() => setRating(value)}>{label}</button>
          ))}
        </fieldset>}
      </>}
      {(intro || feedback) && <button type="button" className="button primary study-check" disabled={busy} onClick={() => next()}>
        {cursor + 1 === session.prompts.length ? 'Finish session' : 'Continue'}
      </button>}
    </article>
  </div>;
}

function LocalRecording() {
  const recorder = useRef<MediaRecorder | undefined>(undefined);
  const stream = useRef<MediaStream | undefined>(undefined);
  const urlRef = useRef<string | undefined>(undefined);
  const active = useRef(true);
  const [recording, setRecording] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const [url, setUrl] = useState<string>();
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
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return null;
  async function toggle() {
    if (recorder.current?.state === 'recording') { recorder.current.stop(); return; }
    if (requesting) return;
    setRequesting(true);
    try {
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
        urlRef.current = URL.createObjectURL(new Blob(chunks, { type: capture.mimeType }));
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
  return <div className="recording-controls">
    <button className="button secondary compact" type="button" disabled={requesting} onClick={() => void toggle()}><Mic size={16} />{recording ? 'Stop recording' : 'Record yourself'}</button>
    {url && <audio src={url} controls />}
    {message && <small className="muted" role="status">{message}</small>}
    <small className="muted">Recording stays on this device for this card.</small>
  </div>;
}
