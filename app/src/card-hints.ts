import type { Entry } from './pack';
import { curatedTeachingProfile } from './teaching';
import { gradeAnswer, isEnglishAnswer, isListeningSkill, isProduction, type Prompt } from './study';

const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function productionClue(entry: Entry, prompt: Prompt) {
  if (!isProduction(prompt.skill)) return;
  return curatedTeachingProfile(entry).productionClues?.find(clue =>
    gradeAnswer(clue.target, prompt.answers) === 'correct');
}

export function alternativeFeedback(entry: Entry, prompt: Prompt, answer: string) {
  const clue = productionClue(entry, prompt);
  if (clue?.alternative && gradeAnswer(answer, prompt.answers) !== 'correct'
    && gradeAnswer(answer, [clue.alternative]) === 'correct') return clue.retry;
}

function spellingHint(target: string) {
  const letters = Array.from(target).filter(c => /\p{L}/u.test(c));
  if (letters.length < 2) return letters.length ? 'One letter.' : '';
  const mask = target.replace(/\p{L}+/gu, word => word[0] + '＿'.repeat(word.length - 1));
  return mask.includes('＿') ? mask : 'Each word is one letter.';
}

export function cardHints(entry: Entry, prompt: Prompt) {
  const profile = curatedTeachingProfile(entry);
  const english = isEnglishAnswer(prompt.skill);
  const listening = isListeningSkill(prompt.skill);
  const target = (prompt.answers[0] ?? '').replace(/\s*\([^)]*\)/g, '').trim();
  const answers = prompt.answers.map(normalize).filter(Boolean);
  const visible = [prompt.cue, prompt.supporting].filter(Boolean).map(value => normalize(value!));
  const safe = (value?: string) => {
    if (!value) return false;
    const text = normalize(value);
    return text && !visible.some(line => line.includes(text)) &&
      !answers.some(answer => (' ' + text + ' ').includes(' ' + answer + ' '));
  };
  const hints: string[] = [];
  if (listening) hints.push('Play the audio again at 0.8×. Listen for the stressed syllable.');
  const authored = productionClue(entry, prompt);
  const clue = [authored?.association, english ? profile.semanticClue : listening ? profile.pronunciationClue : profile.grammar,
    profile.memoryAid, ...(profile.hints ?? []), profile.situation, profile.definition].find(safe);
  if (clue) hints.push(clue);
  else if (!listening) {
    const words = target.split(/\s+/).length;
    hints.push(words > 1 ? `Look for a phrase with ${words} words.` :
      `Part of speech · ${entry.pos.toLowerCase()} · ${target.length} letters`);
  }
  const example = prompt.skill === 'production' ? entry.comparison?.example : entry.example;
  const position = example?.sentence.toLocaleLowerCase('pt').indexOf(example.answer.toLocaleLowerCase('pt')) ?? -1;
  const gap = example && position >= 0
    ? example.sentence.slice(0, position) + '___' + example.sentence.slice(position + example.answer.length)
    : undefined;
  const context = english ? listening ? prompt.cue : example?.sentence :
    [authored?.example, gap, example?.translation].find(safe);
  if (context && (listening && english || safe(context))) hints.push(context);
  const mask = spellingHint(target);
  if (mask) hints.push(mask);
  const distractor = prompt.choices && prompt.choices.length > 2
    ? prompt.choices.find(choice => gradeAnswer(choice, prompt.answers) === 'incorrect') : undefined;
  const unique = [...new Set(hints)];
  if (unique.length > 3) unique.splice(english ? 1 : 2, 1);
  return { hints: unique, distractor };
}
