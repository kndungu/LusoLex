import { useRef, useState } from 'react';
import { BookOpen, ImageIcon, Keyboard, Languages, Mic, PencilLine, SquareDashed, Blocks } from 'lucide-react';
import { alternativeFeedback, productionClue } from './card-hints';
import type { Entry } from './pack';
import { gradeAnswer, isEnglishAnswer, isListeningMeaning, isListeningSkill, isPronunciation, isProduction, isSelfAssessment, meaningAnswers, type Prompt } from './study';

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

// A flag indicates a lexical form the learner is expected to produce.
export function expectedDialect(entry: Entry | undefined, prompt: Prompt) {
  if (!entry?.comparison || prompt.skill === 'introduce' || isEnglishAnswer(prompt.skill)) return;
  const primary = [entry.lemma, ...entry.accepted];
  const european = [entry.comparison.lemma, ...entry.comparison.accepted];
  if (gradeAnswer(entry.lemma, european) === 'correct' &&
      gradeAnswer(entry.comparison.lemma, primary) === 'correct') return;
  if (prompt.skill === 'production') {
    return gradeAnswer(entry.lemma, prompt.answers) === 'correct' ? undefined : 'pt-PT';
  }
  if (prompt.skill === 'sentence-production' || isPronunciation(prompt.skill)) return entry.locale;
  const hasPrimary = prompt.answers.some(answer => gradeAnswer(answer, primary) === 'correct');
  const hasEuropean = prompt.answers.some(answer => gradeAnswer(answer, european) === 'correct');
  if (hasPrimary === hasEuropean) return;
  return hasEuropean ? 'pt-PT' : entry.locale;
}

export function DialectFlag({ entry, prompt }: { entry?: Entry; prompt: Prompt }) {
  const dialect = expectedDialect(entry, prompt);
  if (!dialect) return null;
  const portugal = dialect === 'pt-PT';
  return <span className="dialect-flag">
    <span aria-hidden="true" className="dialect-emoji">{portugal ? '🇵🇹' : '🇧🇷'}</span>
    <span>{portugal ? 'European Portuguese' : 'Brazilian Portuguese'}</span>
  </span>;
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
  const [retry, setRetry] = useState<string>();
  const direction = entry && productionClue(entry, prompt)?.direction;
  function intercept(answer: string) {
    if (!entry) return false;
    const message = alternativeFeedback(entry, prompt, answer);
    if (!message && !needsLanguageRetry(prompt, entry, answer)) return false;
    const language = isEnglishAnswer(prompt.skill) ? 'English' : 'Portuguese';
    setRetry(message ?? `Try again in ${language}. This attempt didn’t affect your score.`);
    input.current?.focus();
    input.current?.select();
    return true;
  }
  return { input, retry, direction, intercept, clear: () => setRetry(undefined) };
}

export function AnswerField({ entry, prompt, value, disabled, onChange, guard }: {
  entry?: Entry;
  prompt: Prompt; value: string; disabled: boolean; onChange: (value: string) => void;
  guard: ReturnType<typeof useLanguageRetry>;
}) {
  const english = isEnglishAnswer(prompt.skill);
  const language = english ? 'English' : 'Portuguese';
  const expected = expectedDialect(entry, prompt);
  const dialect = (expected ?? prompt.locale) === 'pt-BR' ? 'Brazilian Portuguese' : 'European Portuguese';
  const label = english ? 'English meaning' : isListeningSkill(prompt.skill) ? expected ? dialect + ' spelling' : 'Portuguese spelling' : isProduction(prompt.skill) || expected ? dialect + ' answer' : 'Portuguese answer';
  return <div className="response-field">
    {guard.direction && <p className="muted">{guard.direction}</p>}
    <label className="input-label"><span><span className="sr-only">Your answer · </span>{label}</span>
      <span className="response-box">
        {expected ? <span className="response-dialect" aria-hidden="true">
          <span className="dialect-emoji">{expected === 'pt-PT' ? '🇵🇹' : '🇧🇷'}</span>
          <span>{expected === 'pt-PT' ? 'PT-PT' : 'PT-BR'}</span>
        </span> : <b aria-hidden="true">{english ? 'EN' : 'PT'}</b>}
        <input ref={guard.input} required value={value} type="text" maxLength={500}
          placeholder={'Type in ' + language} lang={english ? 'en' : expected ?? prompt.locale}
          autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={disabled}
          onChange={event => { guard.clear(); onChange(event.target.value); }}/>
      </span>
    </label>
    {guard.retry && <p role="status">{guard.retry}</p>}
  </div>;
}
