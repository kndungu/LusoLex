import { AnswerField, ExerciseCue, exerciseMode, useLanguageRetry } from './exercise-cue';
import { useCallback, useState } from 'react';
import { ArrowRight, BookOpen, Check, ChevronLeft, Flag, Lightbulb } from 'lucide-react';
import { AssetImage, AudioButton, localeVoice } from './media';
import { imageForEntry, isListeningSkill, isEnglishAnswer, isSelfAssessment, skillLabels, gradeAnswer } from './study';
import { confusedEntry, needsTuition, teachingProfile, tuitionPrompt, tuitionGuidance, tuitionGuidedPrompt, tuitionDiagnosis, tuitionStageNumber, tuitionTransition, type TuitionCase, type TuitionStage } from './tuition';
import type { StudySnapshot } from './db';
import { SentenceBuilder, sentenceCandidates } from './sentence-practice';
import type { Skill } from './study';

const lessonSteps = ['Diagnose', 'Understand', 'Guided practice', 'Independent recall', 'Confirm'];
const delayedLabels = { day: 'Next-day check', week: 'Seven-day check', month: 'Thirty-day check' } as const;

export function DeepDive({ item, snapshot, voices, busy, pending, onPause, onStep, onResume, onSentenceComplete }: {
  onSentenceComplete?: (id: string) => Promise<void>;
  item: TuitionCase; snapshot: StudySnapshot; voices: SpeechSynthesisVoice[]; busy: boolean; pending: number;
  onPause: () => void; onStep: (stage: TuitionStage, answer?: string) => void; onResume: () => void;
}) {
  const { entry, stage, skill, pack } = item;
  const profile = teachingProfile(entry);
  const guided = stage === 'guide' || stage === 'guide-context' || stage === 'interlude';
  const prompt = guided ? tuitionGuidedPrompt(item) : tuitionPrompt(item);
  const [build, setBuild] = useState(false);
  const sentenceCandidate = guided && (skill.includes('listening') || skill === 'context') ? sentenceCandidates([pack], new Set([entry.id]))[0] : undefined;
  const guard = useLanguageRetry(prompt, entry);
  const mode = stage === 'diagnose' || stage === 'explain' || !needsTuition(item) ? undefined : exerciseMode(prompt);
  const [answer, setAnswer] = useState('');
  const [played, setPlayed] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const [hintIndex, setHintIndex] = useState(item.retries);
  const [flag, setFlag] = useState(false);
  const onPlayback = useCallback(() => setPlayed(true), []);
  const onAudioFailure = useCallback(() => setAudioFailed(true), []);
  const illustration = imageForEntry(entry);
  const voice = pack.kind === 'practice' ? localeVoice(voices, prompt.locale) : undefined;
  const listening = isListeningSkill(prompt.skill);
  const complete = !needsTuition(item);
  const step = tuitionStageNumber(stage);
  const followup = stage === 'day' || stage === 'week' || stage === 'month' ? delayedLabels[stage] : undefined;
  const last = item.lastAttempt;
  const lastMiss = item.misses.at(-1);
  const failedPrompt = last && last.result !== 'correct' && last.tuition && ['first','second','day','week','month'].includes(last.tuition)
    ? tuitionPrompt({ ...item, stage: last.tuition as 'first' | 'second' | 'day' | 'week' | 'month', retries: Math.max(0, item.retries - 1) }) : undefined;
  const guidance = tuitionGuidance(entry, skill, hintIndex);
  const other = confusedEntry(item, snapshot.packs);
  const diagnosis = tuitionDiagnosis(item, other);
  const examples = profile.examples ?? [];
  const example = (examples[hintIndex % examples.length] ?? entry.example);
  const separateExample = example && !guidance.text.includes(example.sentence) ? example : examples.find(value => !guidance.text.includes(value.sentence));
  const due = item.due ? new Date(item.due).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }) : '';
  const nextStage = tuitionTransition(stage);
  const title = complete ? stage === 'established' ? 'Recall confirmed' : stage === 'flagged' ? 'Card flagged' : 'Lesson complete'
    : stage === 'diagnose' ? `Let’s work on ${entry.lemma}` : stage === 'explain' ? 'Understand the difference'
      : stage === 'guide' ? 'Practise with help' : stage === 'guide-context' ? 'Try another clue'
        : stage === 'interlude' ? 'Make a connection' : stage === 'first' ? 'Recall from memory' : stage === 'second' ? 'Confirm your recall' : 'What stuck?';
  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!nextStage || busy || listening && !played || !answer.trim()) return;
    if (guard.intercept(answer)) return;
    if (guided && gradeAnswer(answer, prompt.answers) !== 'correct') {
      setFeedback(true);
      setHintIndex(index => index + 1);
      return;
    }
    onStep(nextStage, answer);
  }
  if (build && sentenceCandidate) return <div className="session-container"><button className="button subtle" onClick={() => setBuild(false)}>Back to Deep Dive</button><SentenceBuilder onSentenceComplete={onSentenceComplete} candidate={sentenceCandidate} onNext={() => setBuild(false)} onSkip={() => setBuild(false)}/></div>;
  return <div className="session-container tuition-container">
    <header className="session-header tuition-header"><button className="button subtle back-link" onClick={onPause}><ChevronLeft size={18} /> Today</button>
      <span className="muted small">{pending ? `${pending} ${pending === 1 ? 'lesson' : 'lessons'} due` : 'Deep Dive'}</span></header>
    {!complete && <section className="tuition-track" aria-label="Lesson progress">
      <div className="session-progress"><span>{followup ?? (stage === 'guide' ? 'Guided practice · 1 of 2' : stage === 'guide-context' ? 'Guided practice · 2 of 2' : stage === 'interlude' ? 'Independent recall · connection' : lessonSteps[step - 1])}</span><span>{followup ? 'Retention check' : `Step ${step} of 5`}</span></div>
      <ol className="tuition-steps">{lessonSteps.map((label, index) => <li key={label} className={index + 1 === step && !followup ? 'current' : index + 1 < step || followup ? 'done' : ''} aria-current={index + 1 === step && !followup ? 'step' : undefined}><span /><small>{label}</small></li>)}</ol>
    </section>}
    <article data-mode={mode} className="panel tuition-card">
      <div className="tuition-hero"><div className="hero-kicker">{mode ? <ExerciseCue mode={mode}/> : <><BookOpen size={16} /> {skillLabels[skill]}</>}</div><h1>{title}</h1>
        <p>{complete ? 'Your regular practice has been saved.' : stage === 'diagnose' ? 'Let’s identify what has been difficult.' : stage === 'explain' ? 'Connect the word to something meaningful.' : guided ? 'Use the clue, then try the answer.' : 'Retrieve the answer independently.'}</p>
      </div>
      <div className="tuition-content">{sentenceCandidate && <button className="button secondary" onClick={() => setBuild(true)}>Build this example by ear</button>}
        {last && (stage === 'explain' || stage === 'interlude' || complete) && <div className={`tuition-feedback ${last.result === 'correct' ? 'positive' : 'retry'}`} role="status">
          <strong>{last.result === 'correct' ? 'Good recall!' : last.result === 'near_miss' ? 'Almost — check the spelling' : 'Let’s try a different approach'}</strong>
          {last.result !== 'correct' && <p>{last.answer ? `You answered “${last.answer}”. ` : 'You asked for help. '}{failedPrompt && <>The target was <b>{failedPrompt.answers[0]}</b>. </>}We’ll practise the difficult part again before the next test.</p>}
        </div>}
        {complete ? <>
          <div className="tuition-note"><Check size={19} /><div><strong>{stage === 'established' ? 'All retention checks passed' : stage === 'flagged' ? 'Marked for a content check' : 'Practice saved'}</strong>
            <p>{due && stage !== 'flagged' && stage !== 'established' ? `Your next independent check is on ${due}.` : stage === 'established' ? 'You recalled this meaning after the one-day, seven-day and thirty-day checks.' : 'You can return to this lesson manually.'}</p></div></div>
          <button className="button primary tuition-primary" onClick={onResume}>{pending ? 'Next lesson' : 'Resume practice'} <ArrowRight size={18}/></button>
        </> : stage === 'diagnose' ? <>
          <div className="tuition-term"><strong lang={entry.locale}>{entry.lemma}</strong><p>{entry.gloss}</p></div>
          <section className="tuition-note"><div><strong>{diagnosis.title}</strong><p>{diagnosis.detail}</p><p>{item.misses.length ? `${item.misses.length} recent missed attempts` : 'You selected this word for extra practice.'}</p>{lastMiss?.answer && <p>Previous answer · <b>{lastMiss.answer}</b></p>}</div></section>
          {other && <div className="tuition-contrast"><div><small>Target word</small><b>{entry.lemma}</b><p>{entry.gloss}</p></div><div><small>Common mix-up</small><b>{other.lemma}</b><p>{other.gloss}</p></div></div>}
          <button className="button primary tuition-primary" disabled={busy} onClick={() => onStep('diagnose')}>Understand this word <ArrowRight size={18}/></button>
        </> : stage === 'explain' ? <>
          <div className="tuition-word"><div className="tuition-term"><strong lang={entry.locale}>{entry.lemma}</strong><p>{entry.gloss} · {entry.pos.toLowerCase()}</p>{entry.pronunciation && <small>{entry.pronunciation.ipa}</small>}
            <AudioButton id={entry.media.word_audio} text={entry.lemma} label="Hear the word" voice={voice}/></div>
            {illustration && <AssetImage id={illustration} label={entry.gloss}/>}</div>
          <div className="tuition-note tuition-hint"><Lightbulb size={20}/><div><strong>{guidance.label}</strong><p>{guidance.text}</p><button className="button subtle compact" onClick={() => setHintIndex(index => index + 1)}>Try a different hint</button></div></div>
          {other && <div className="tuition-contrast"><div><small>Target</small><b>{entry.lemma}</b><p>{entry.gloss}</p></div><div><small>Compare with</small><b>{other.lemma}</b><p>{other.gloss}</p></div></div>}
          {separateExample && <blockquote className="example-box"><b lang={entry.locale}>{separateExample.sentence}</b><p>{separateExample.translation}</p></blockquote>}
          <details className="tuition-details"><summary>More about this word</summary>{profile.explanation && <p>{profile.explanation}</p>}{profile.grammar && <p>{profile.grammar}</p>}
            {profile.confusions?.map(c => <p key={c.lemma}><b>{c.lemma}</b> · {c.distinction}</p>)}
            {profile.combinations?.length ? <p>{profile.combinations.join(' · ')}</p> : null}
            {profile.conjugations?.map(c => <p key={c.tense}><b>{c.tense}</b> · {c.forms.join(', ')}</p>)}</details>
          <button className="button primary tuition-primary" disabled={busy} onClick={() => onStep('explain')}>Start guided practice <ArrowRight size={18}/></button>
        </> : <form onSubmit={submit}>
          {listening ? <><AudioButton id={prompt.audio} text={prompt.cue} voice={voice} label="Listen" onPlayback={onPlayback} onFailure={onAudioFailure}/><small className="exercise-locale">Audio · {prompt.locale === 'pt-BR' ? 'Brazilian Portuguese' : 'European Portuguese'}</small><p>{isEnglishAnswer(prompt.skill) ? 'Give the meaning in English.' : 'Type what you hear in Portuguese.'}</p></> : <>
            <p className="tuition-cue" lang={isEnglishAnswer(prompt.skill) || prompt.skill === 'context' || (prompt.format === 'definition' || prompt.format === 'grammar') ? 'pt' : 'en'}>{prompt.cue}</p>{prompt.supporting && <p className="muted">{prompt.supporting}</p>}
            <p className="muted small">{isEnglishAnswer(prompt.skill) ? 'Answer in English.' : 'Answer in Portuguese.'}</p></>}
          {guided && <div className="tuition-note tuition-hint"><Lightbulb size={18}/><div><strong>{guidance.label}</strong><p>{guidance.text}</p><button type="button" className="button subtle compact" onClick={() => setHintIndex(index => index + 1)}>Another hint</button></div></div>}
          {guided && prompt.choices ? <fieldset className="tuition-choices"><legend>Choose an answer</legend>{prompt.choices.map(choice => <label key={choice} className={answer === choice ? 'selected' : ''}><input type="radio" name="tuition-choice" value={choice} checked={answer === choice} onChange={() => {setAnswer(choice);setFeedback(false);}}/>{choice}</label>)}</fieldset>
            : <AnswerField prompt={prompt} value={answer} guard={guard} disabled={busy || listening && !played} onChange={value => { setAnswer(value); setFeedback(false); }}/>}
          {feedback && <div className="tuition-feedback retry" role="status"><strong>Try again</strong><p>The target is <b>{prompt.answers[0]}</b>. Compare the clue, then enter or select the correct answer.</p></div>}
          {audioFailed && <p role="alert" className="muted small">Audio unavailable. Pause or flag this card to continue later.</p>}
          <button type="submit" disabled={busy || listening && !played || !answer.trim()} className="button primary tuition-primary">{guided ? 'Continue' : 'Check answer'}<ArrowRight size={17}/></button>
          {!guided && <button type="button" className="button subtle" disabled={busy || listening && !played} onClick={() => nextStage && onStep(nextStage, '')}>I need help</button>}
        </form>}
        {!complete && <div className="tuition-actions">{flag ? <><p>Flag this card as needing a content or audio check?</p><button className="button secondary compact" disabled={busy} onClick={() => onStep('flag')}>Flag and return</button><button className="button subtle compact" onClick={() => setFlag(false)}>Cancel</button></> : <button className="button subtle compact" onClick={() => setFlag(true)}><Flag size={14}/> Flag a faulty card</button>}</div>}
      </div>
    </article>
  </div>;
}

export function TuitionProgress({ cases, snapshot, onStudy, onManual }: { cases: TuitionCase[]; snapshot: StudySnapshot; onStudy: (key?: string) => void; onManual: (entryId: string, skill: Skill) => void }) {
  const failed = new Map<string, {entryId: string; skill: Skill}>();
  for (const review of [...snapshot.reviews].reverse()) if (review.result !== 'correct' && !review.selfAssessed && !isSelfAssessment(review.skill) && !cases.some(c => c.entry.id === review.entryId && c.skill === review.skill)) failed.set(`${review.entryId}:${review.skill}`,review);
  const entries = new Map(snapshot.packs.flatMap(pack => pack.entries.map(entry => [entry.id, entry] as const)));
  const due = cases.filter(needsTuition).length;
  const confirmed = cases.filter(item => item.stage === 'established').length;
  const waiting = cases.filter(item => item.stage.startsWith('waiting-')).length;
  return <section className="panel section-panel tuition-progress"><h2>Words that need attention</h2>
    <div className="tuition-summary"><div><b>{due}</b><small>Due now</small></div><div><b>{waiting}</b><small>Retention checks</small></div><div><b>{confirmed}</b><small>Confirmed</small></div></div>
    {cases.length === 0 && failed.size === 0 && <p className="muted">Repeated difficulties will appear here as you study.</p>}
    {cases.map(item => <div className="tuition-row" key={item.key}><div><b>{item.entry.lemma}</b><small>{skillLabels[item.skill]} · {needsTuition(item) ? 'Tuition due' : item.stage === 'flagged' ? 'Flagged' : item.stage === 'established' ? 'Recall confirmed' : `Check due ${new Date(item.due!).toLocaleDateString()}`}</small></div>{needsTuition(item) ? <button className="button secondary compact" onClick={() => onStudy(item.key)}>Continue</button> : <button className="button subtle compact" onClick={() => onManual(item.entry.id,item.skill)}>Practise</button>}</div>)}
    {[...failed.values()].slice(0,10).map(row => {const entry = entries.get(row.entryId);return entry && <div className="tuition-row" key={`${row.entryId}:${row.skill}`}><div><b>{entry.lemma}</b><small>{skillLabels[row.skill]} · Recent miss</small></div><button className="button secondary compact" onClick={() => onManual(row.entryId,row.skill)}>Deep Dive</button></div>;})}
  </section>;
}
