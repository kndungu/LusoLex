import { useCallback, useState } from 'react';
import { ArrowRight, BookOpen, Check, ChevronLeft, Flag } from 'lucide-react';
import { AssetImage, AudioButton, localeVoice } from './media';
import { imageForEntry, isListeningSkill, isEnglishAnswer, isSelfAssessment, skillLabels, gradeAnswer } from './study';
import { confusedEntry, needsTuition, teachingProfile, tuitionPrompt, type TuitionCase, type TuitionStage } from './tuition';
import type { StudySnapshot } from './db';
import type { Skill } from './study';

export function DeepDive({ item, snapshot, voices, busy, onPause, onStep, onResume }: {
  item: TuitionCase; snapshot: StudySnapshot; voices: SpeechSynthesisVoice[]; busy: boolean;
  onPause: () => void; onStep: (stage: TuitionStage, answer?: string) => void; onResume: () => void;
}) {
  const { entry, stage, skill, pack } = item;
  const prompt = tuitionPrompt(item);
  const profile = teachingProfile(entry);
  const [answer, setAnswer] = useState('');
  const [played, setPlayed] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);
  const [guided, setGuided] = useState(false);
  const [flag, setFlag] = useState(false);
  const onPlayback = useCallback(() => setPlayed(true), []);
  const onAudioFailure = useCallback(() => setAudioFailed(true), []);
  const illustration = imageForEntry(entry);
  const voice = pack.kind === 'practice' ? localeVoice(voices, prompt.locale) : undefined;
  const listening = isListeningSkill(skill);
  const explanation = stage === 'explain';
  const separation = stage === 'interlude';
  const followup = stage === 'day' || stage === 'week';
  const other = explanation ? confusedEntry(item, snapshot.packs) : undefined;
  const example = profile.examples?.[0] ?? entry.example;
  const complete = !needsTuition(item);
  const stageLabel = explanation ? 'Understand' : separation ? 'Make a connection' : followup ? 'Delayed recall' : 'Independent recall';
  const progress = explanation ? 0 : stage === 'first' ? 1 : separation ? 2 : 3;
  return <div className="session-container tuition-container">
    <header className="session-header"><button className="button subtle back-link" onClick={onPause}><ChevronLeft size={18} /> Today</button><span className="muted small">Deep Dive · {skillLabels[skill]}</span></header>
    {!complete && <><div className="session-progress"><span>{stageLabel}</span><span>{followup ? stage === 'day' ? 'Next-day check' : 'Seven-day check' : `${progress + 1} of 4`}</span></div><progress value={followup ? 3 : progress} max={4} aria-label="Tuition progress" /></>}
    <article className="panel tuition-card">
      <div className="tuition-hero"><p className="hero-kicker"><BookOpen size={16} /> {complete ? 'Deep Dive' : stageLabel}</p>
        <h1>{complete ? stage === 'established' ? 'Recall confirmed' : 'Ready to return' : explanation ? `Let’s work on ${entry.lemma}` : separation ? 'Make a connection' : stage === 'first' ? 'Recall from memory' : stage === 'second' ? 'Recall again' : 'What stuck?'}</h1>
        <p>{complete ? 'Your regular review is saved.' : explanation ? `${item.misses.length ? 'This word has been difficult in recent practice.' : 'Build a stronger memory for this word.'} We’ll work on ${skillLabels[skill].toLowerCase()}.` : separation ? 'Study a different clue before recalling the word again.' : 'Answer independently. Take your time.'}</p>
      </div>
      <div className="tuition-content">
        {complete ? <><div className="tuition-note"><Check size={19} /> {stage === 'waiting-day' || stage === 'waiting-week' ? 'Tuition complete. A delayed recall check is scheduled.' : stage === 'flagged' ? 'Card flagged for review.' : 'Your delayed recall check is complete.'}</div><button className="button primary" onClick={onResume}>Resume practice <ArrowRight size={18} /></button></> : explanation ? <>
          {illustration && <AssetImage id={illustration} label={entry.gloss} />}
          <div className="tuition-term"><strong lang={entry.locale}>{entry.lemma}</strong><p>{entry.gloss} · {entry.pos.toLowerCase()}</p>{entry.pronunciation && <small>{entry.pronunciation.ipa}</small>}</div>
          <AudioButton id={entry.media.word_audio} text={entry.lemma} label="Hear the word" voice={voice} />
          {profile.explanation && <p>{profile.explanation}</p>}{profile.grammar && <p>{profile.grammar}</p>}{entry.usage_note && <p>{entry.usage_note}</p>}
          {(profile.syllables || profile.stress) && <p><b>{profile.syllables}</b>{profile.stress && ` · stress on ${profile.stress}`}</p>}
          {profile.memoryAid && <div className="tuition-note">{profile.memoryAid}</div>}
          {other && <div className="tuition-contrast"><p><b>{entry.lemma}</b> · {entry.gloss}</p><p><b>{other.lemma}</b> · {other.gloss}</p></div>}
          {profile.confusions?.map(c => <div key={c.lemma} className="tuition-note"><b>{c.lemma}</b> · {c.meaning}<p>{c.distinction}</p></div>)}
          {entry.comparison && <p>European Portuguese · <b>{entry.comparison.lemma}</b> {entry.comparison.note}</p>}
          {example && <blockquote className="example-box"><b lang={entry.locale}>{example.sentence}</b><p>{example.translation}</p></blockquote>}
          {profile.hints?.length ? <details><summary>Memory hints</summary><ol>{profile.hints.map(hint => <li key={hint}>{hint}</li>)}</ol></details> : null}
          {profile.conjugations?.map(c => <p key={c.tense}><b>{c.tense}</b> · {c.forms.join(', ')}</p>)}
          {profile.combinations?.length ? <p>{profile.combinations.join(' · ')}</p> : null}
          {entry.forms.length > 1 && <p className="muted small">Forms · {entry.forms.slice(0,12).join(', ')}</p>}
          <div className="tuition-note"><small>Target answer</small><br/><b>{prompt.answers[0]}</b>{item.misses.at(-1)?.answer && <p>Previous answer · {item.misses.at(-1)!.answer}</p>}</div>
          <form onSubmit={event => {event.preventDefault(); if (gradeAnswer(answer, prompt.answers) === 'correct') onStep('guided'); else setGuided(true);}}>
            <label className="input-label">Guided practice · type the target answer<input required value={answer} onChange={event => {setAnswer(event.target.value); setGuided(false);}} maxLength={500} autoComplete="off" /></label>
            {guided && <p role="status" className="muted small">Compare your answer with the target above and try again.</p>}
            <button type="submit" className="button primary" disabled={busy}>Try without help <ArrowRight size={17} /></button>
          </form>
        </> : separation ? <>
          {example ? <blockquote className="example-box"><b lang={entry.locale}>{example.sentence}</b><p>{example.translation}</p></blockquote> : <p>{entry.lemma} · {entry.gloss}</p>}
          <p>Connect the Portuguese word with its meaning. Then look away before the next recall.</p>
          <form onSubmit={event => {event.preventDefault(); if (gradeAnswer(answer, [entry.lemma, ...entry.accepted]) === 'correct') onStep('interlude'); else setGuided(true);}}>
            <label className="input-label">Type the Portuguese dictionary form<input required value={answer} maxLength={500} onChange={event => {setAnswer(event.target.value); setGuided(false);}} autoComplete="off" /></label>
            {guided && <p className="muted small">The dictionary form is {entry.lemma}. Try again.</p>}
            <button type="submit" className="button primary" disabled={busy}>Next recall <ArrowRight size={18}/></button>
          </form>
        </> : <form onSubmit={event => {event.preventDefault(); onStep(stage as TuitionStage, answer);}}>
          {listening ? <><AudioButton id={prompt.audio} text={prompt.cue} voice={voice} label="Listen" onPlayback={onPlayback} onFailure={onAudioFailure} /><p>{isEnglishAnswer(skill) ? 'Give the meaning in English.' : 'Type what you hear in Portuguese.'}</p></> : <><p className="tuition-cue" lang={isEnglishAnswer(skill) || skill === 'context' ? 'pt' : 'en'}>{prompt.cue}</p>{skill === 'context' && prompt.supporting && <p>{prompt.supporting}</p>}<p className="muted small">{isEnglishAnswer(skill) ? 'Answer in English.' : 'Answer in Portuguese.'}</p></>}
          <label className="input-label">Your answer<input required value={answer} maxLength={500} onChange={event => setAnswer(event.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
          {audioFailed && <p role="alert" className="muted small">Audio unavailable. Pause or flag this card to continue later.</p>}
          <button type="submit" disabled={busy || listening && !played} className="button primary">Check answer</button>
          <button type="button" className="button subtle" disabled={busy || listening && !played} onClick={() => onStep(stage as TuitionStage, '')}>I need help</button>
        </form>}
        {!complete && <div className="tuition-actions">{flag ? <><p>Flag this card as needing a content or audio check?</p><button className="button secondary compact" disabled={busy} onClick={() => onStep('flag')}>Flag and return</button><button className="button subtle compact" onClick={() => setFlag(false)}>Cancel</button></> : <button className="button subtle compact" onClick={() => setFlag(true)}><Flag size={14}/> Flag a faulty card</button>}</div>}
      </div>
    </article>
  </div>;
}

export function TuitionProgress({ cases, snapshot, onStudy, onManual }: { cases: TuitionCase[]; snapshot: StudySnapshot; onStudy: () => void; onManual: (entryId: string, skill: Skill) => void }) {
  const failed = new Map<string, {entryId: string; skill: Skill}>();
  for (const review of [...snapshot.reviews].reverse()) if (review.result !== 'correct' && !review.selfAssessed && !isSelfAssessment(review.skill) && !cases.some(c => c.entry.id === review.entryId && c.skill === review.skill)) failed.set(`${review.entryId}:${review.skill}`,review);
  const entries = new Map(snapshot.packs.flatMap(pack => pack.entries.map(entry => [entry.id, entry] as const)));
  return <section className="panel section-panel tuition-progress"><h2>Words that need attention</h2>
    {cases.length === 0 && failed.size === 0 && <p className="muted">Repeated difficulties will appear here as you study.</p>}
    {cases.map(item => <div className="tuition-row" key={item.key}><div><b>{item.entry.lemma}</b><small>{skillLabels[item.skill]} · {needsTuition(item) ? 'Tuition due' : item.stage === 'flagged' ? 'Flagged' : item.stage === 'established' ? 'Recall confirmed' : `Check due ${new Date(item.due!).toLocaleDateString()}`}</small></div>{needsTuition(item) ? <button className="button secondary compact" onClick={onStudy}>Continue</button> : <button className="button subtle compact" onClick={() => onManual(item.entry.id,item.skill)}>Practise</button>}</div>)}
    {[...failed.values()].slice(0,10).map(row => {const entry = entries.get(row.entryId);return entry && <div className="tuition-row" key={`${row.entryId}:${row.skill}`}><div><b>{entry.lemma}</b><small>{skillLabels[row.skill]} · Recent miss</small></div><button className="button secondary compact" onClick={() => onManual(row.entryId,row.skill)}>Deep Dive</button></div>;})}
  </section>;
}
