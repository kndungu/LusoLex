import { useRef, useState } from 'react';
import { BookOpen, ImageIcon, Keyboard, Languages, Mic, PencilLine, SquareDashed, Blocks } from 'lucide-react';
import type { Entry } from './pack';
import { gradeAnswer, isEnglishAnswer, isListeningMeaning, isListeningSkill, isPronunciation, isSelfAssessment, meaningAnswers, type Prompt } from './study';

const modes = {
  intro: { icon: BookOpen, label: 'New word' },
  meaning: { icon: Languages, label: 'Meaning' },
  dictation: { icon: PencilLine, label: 'Dictation' },
  production: { icon: Keyboard, label: 'Portuguese recall' },
  gap: { icon: SquareDashed, label: 'Fill the gap' },
  speech: { icon: Mic, label: 'Pronunciation' },
  blocks: { icon: Blocks, label: 'Sentence building' },
  picture: { icon: ImageIcon, label: 'Picture recognition' },
};

export function exerciseMode(prompt: Prompt) {
  if (prompt.skill === 'introduce') return 'intro';
  if (prompt.imageChoices) return 'picture';
  if (isPronunciation(prompt.skill)) return 'speech';
  if (isEnglishAnswer(prompt.skill)) return 'meaning';
  if (isListeningSkill(prompt.skill)) return 'dictation';
  if (prompt.skill === 'context' || prompt.format === 'grammar' || prompt.format === 'collocation') return 'gap';
  return 'production';
}

export function ExerciseCue({ mode }: { mode: keyof typeof modes }) {
  const { icon: Icon, label } = modes[mode];
  return <span className="exercise-cue"><Icon size={23} aria-hidden="true"/>{label}</span>;
}

// Only intercept a recognized response to the opposite listening exercise.
// Preserve the normal grader's accepted alternatives and accent feedback.
export function needsLanguageRetry(prompt: Prompt, entry: Entry, answer: string) {
  if (!isListeningSkill(prompt.skill) || isSelfAssessment(prompt.skill) || prompt.choices ||
      !answer.trim() || gradeAnswer(answer, prompt.answers) !== 'incorrect') return false;
  const opposite = isListeningMeaning(prompt.skill)
    ? prompt.reference ? [prompt.reference, prompt.cue] : [prompt.cue, ...entry.accepted]
    : meaningAnswers(entry);
  return gradeAnswer(answer, opposite) === 'correct';
}

export function useLanguageRetry(prompt: Prompt, entry?: Entry) {
  const input = useRef<HTMLInputElement>(null);
  const [retry, setRetry] = useState(false);
  function intercept(answer: string) {
    if (!entry || !needsLanguageRetry(prompt, entry, answer)) return false;
    setRetry(true);
    input.current?.focus();
    input.current?.select();
    return true;
  }
  return { input, retry, intercept, clear: () => setRetry(false) };
}

export function AnswerField({ prompt, value, disabled, onChange, guard }: {
  prompt: Prompt; value: string; disabled: boolean; onChange: (value: string) => void;
  guard: ReturnType<typeof useLanguageRetry>;
}) {
  const english = isEnglishAnswer(prompt.skill);
  const language = english ? 'English' : 'Portuguese';
  const label = english ? 'English meaning' : isListeningSkill(prompt.skill) ? 'Portuguese spelling' : 'Portuguese answer';
  return <div className="response-field">
    <label className="input-label"><span><span className="sr-only">Your answer · </span>{label}</span>
      <span className="response-box">
        <b aria-hidden="true">{english ? 'EN' : 'PT'}</b>
        <input ref={guard.input} required value={value} type="text" maxLength={500}
          placeholder={'Type in ' + language} lang={english ? 'en' : prompt.locale}
          autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={disabled}
          onChange={event => { guard.clear(); onChange(event.target.value); }}/>
      </span>
    </label>
    {guard.retry && <p role="status">Try again in {language}. This attempt didn’t affect your score.</p>}
  </div>;
}
