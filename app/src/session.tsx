import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpen, Check, ChevronLeft, Ear, PencilLine, X } from 'lucide-react';
import { Rating, type Grade } from 'ts-fsrs';
import { advanceSession, saveDraft, submitAnswer } from './db';
import { AssetImage, AudioButton, localeVoice } from './media';
import type { Pack } from './pack';
import { useStudyDatabase } from './study-database-context';
import { isEnglishAnswer, isListeningMeaning, isListeningSkill, isProduction, mixedReviewId, skillLabels, type Session } from './study';

const ratingOptions = [
  [Rating.Again, 'Again'],
  [Rating.Hard, 'Hard'],
  [Rating.Good, 'Good'],
  [Rating.Easy, 'Easy'],
] as const;

export function SessionView({ session, pack, voices, busy, perform, onBack, onFinish }: {
  session: Session; pack: Pack; voices: SpeechSynthesisVoice[]; busy: boolean;
  perform: (action: () => Promise<void>) => void; onBack: () => void; onFinish: () => void | Promise<void>;
}) {
  const database = useStudyDatabase();
  const { cursor, feedback, sessionId } = session;
  const prompt = session.prompts[cursor];
  const entry = pack.entries.find(({ id }) => id === prompt.entryId);
  const [answer, setAnswer] = useState(session.draft);
  const [rating, setRating] = useState<Grade | undefined>(feedback?.rating);
  const [audioFailed, setAudioFailed] = useState(false);
  const [heard, setHeard] = useState(false);
  const promptHeading = useRef<HTMLHeadingElement>(null);
  const onAudioFailure = useCallback(() => setAudioFailed(true), []);
  const onPlayback = useCallback(() => setHeard(true), []);
  const voice = pack.kind === 'practice' ? localeVoice(voices, prompt.locale) : undefined;
  useEffect(() => {
    promptHeading.current?.focus({ preventScroll: true });
  }, []);

  function next(skipListening = false) {
    perform(async () => {
      const result = await advanceSession(sessionId, cursor, {
        rating, skipListening, practiceAudio: Boolean(localeVoice(voices, pack.locale)),
      }, new Date(), database);
      if (result === 'finished') await onFinish();
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    perform(async () => { await submitAnswer(sessionId, cursor, answer, new Date(), database); });
  }

  const intro = prompt.skill === 'introduce';
  const listening = isListeningSkill(prompt.skill);
  const audioReady = !listening || Boolean(heard);
  const title = intro ? prompt.cue : listening ? isListeningMeaning(prompt.skill) ? 'Listen and give the meaning' : 'Listen and type in Portuguese'
    : prompt.skill === 'meaning' ? prompt.choices ? 'Choose the meaning' : 'Recall the meaning'
      : prompt.skill === 'context' ? 'Fill in the missing word' : 'Recall in Portuguese';
  const Icon = intro ? BookOpen : listening ? Ear : PencilLine;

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
    <article className="panel session-panel">
      <div className="prompt-icon"><Icon size={18} aria-hidden="true" /> <span>{skillLabels[prompt.skill]} · {prompt.locale}</span></div>
      <h1 ref={promptHeading} tabIndex={-1} className={intro ? 'study-term' : undefined}
        lang={intro ? prompt.locale : undefined}>{title}</h1>
      {intro && entry && <>
        <p className="session-gloss">{entry.gloss} <span>· {entry.pos.toLowerCase()}</span></p>
        {pack.sourceContexts?.[entry.id] && <blockquote className="example-box" lang={pack.locale}>
          {pack.sourceContexts[entry.id].text}
        </blockquote>}
        {entry.pronunciation && <p className="ipa">{entry.pronunciation.ipa}</p>}
        {entry.media.image && <AssetImage id={entry.media.image} label={entry.gloss} />}
        {entry.example && <div className="example-box">
          <p lang={pack.sourceAudioLocales?.[entry.id] ?? entry.locale}>{entry.example.sentence}</p>
          <span>{entry.example.translation}</span>
        </div>}
        <AudioButton id={entry.media.word_audio} text={entry.lemma} label="Play word" voice={voice} />
        {(entry.media.example_audio || voice) && entry.example && <AudioButton
          id={entry.media.example_audio} text={entry.example.sentence} label="Play example" voice={voice} />}
      </>}
      {listening && <AudioButton id={prompt.audio} text={prompt.cue} label="Play audio" voice={voice}
        onFailure={onAudioFailure} onPlayback={onPlayback} />}
      {!intro && !listening && <p className={prompt.skill === 'context' ? 'prompt-word context-cue' : 'prompt-word'}
        lang={isProduction(prompt.skill) ? 'en' : prompt.locale}>{prompt.cue}</p>}
      {prompt.supporting && <p className="muted">{prompt.supporting}</p>}
      {!intro && !feedback && <form onSubmit={submit} className="answer-form">
        {prompt.choices ? <fieldset className="choices" disabled={busy}>
          <legend className="sr-only">Choose an answer</legend>
          {prompt.choices.map((choice) => <label className={answer === choice ? 'selected-choice' : ''} key={choice}>
            <input type="radio" name="answer" value={choice} checked={answer === choice} onChange={(event) => {
              setAnswer(event.target.value);
              void saveDraft(sessionId, cursor, event.target.value, database);
            }} />
            {choice}
          </label>)}
        </fieldset> : <label className="input-label">Your answer
          <input value={answer} type="text" maxLength={500}
            lang={isEnglishAnswer(prompt.skill) ? 'en' : prompt.locale} autoCapitalize="none" spellCheck={false}
            disabled={busy || !audioReady} onChange={(event) => {
              setAnswer(event.target.value);
              void saveDraft(sessionId, cursor, event.target.value, database);
            }} />
        </label>}
        <button type="submit" className="button primary" disabled={!answer.trim() || busy || !audioReady}>Check answer</button>
        <button type="button" className="button subtle" disabled={busy || !audioReady}
          onClick={() => perform(async () => { await submitAnswer(sessionId, cursor, '', new Date(), database, true); })}>Reveal answer</button>
        {listening && <button type="button" className="button subtle" disabled={busy}
          onClick={() => next(true)}>{audioFailed ? 'Skip unavailable audio' : 'Defer audio'}</button>}
      </form>}
      {feedback && <>
        <div role="status" className={`feedback ${feedback.result}`}>
          {feedback.result === 'correct' ? <Check size={19} /> : <X size={19} />}
          <div><strong>{feedback.result === 'correct' ? feedback.assisted ? 'Correct with choices' : 'Correct' : feedback.result === 'near_miss' ? 'Check the accents' : 'Try this answer'}</strong>
            <span lang={isEnglishAnswer(prompt.skill) ? 'en' : prompt.locale}>{prompt.answers[0]}</span></div>
        </div>
        {isListeningMeaning(prompt.skill) && <p className="muted" lang={prompt.locale}>{prompt.cue}</p>}
        {feedback.result !== 'incorrect' && <fieldset className="rating-options">
          <legend>How well did you remember?</legend>
          {ratingOptions.filter(([value]) => (feedback.result === 'correct' && !feedback.assisted) || value <= Rating.Hard).map(([value, label]) => (
            <button type="button" className="button secondary compact" key={value}
              aria-pressed={(rating ?? feedback.rating) === value} onClick={() => setRating(value)}>{label}</button>
          ))}
        </fieldset>}
      </>}
      {(intro || feedback) && <button type="button" className="button primary" disabled={busy} onClick={() => next()}>
        {cursor + 1 === session.prompts.length ? 'Finish session' : 'Continue'}
      </button>}
    </article>
  </div>;
}
