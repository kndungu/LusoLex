import type { Entry } from './pack';
import { curatedTeachingProfile } from './teaching';
import { gradeAnswer, isEnglishAnswer, isListeningSkill, type Prompt } from './study';

const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function cardHints(entry: Entry, prompt: Prompt) {
  const profile = curatedTeachingProfile(entry);
  const english = isEnglishAnswer(prompt.skill);
  const listening = isListeningSkill(prompt.skill);
  const target = (prompt.answers[0] ?? '').replace(/\s*\([^)]*\)/g, '').trim();
  const answers = prompt.answers.map(normalize).filter(Boolean);
  const safe = (value?: string) => value && value !== prompt.cue && value !== prompt.supporting &&
    !answers.some(answer => (' ' + normalize(value) + ' ').includes(' ' + answer + ' '));
  const hints: string[] = [];
  if (listening) hints.push('Play the audio again at 0.8×. Listen for the stressed syllable.');
  const clue = [english ? profile.semanticClue : listening ? profile.pronunciationClue : profile.grammar,
    profile.memoryAid, ...(profile.hints ?? []), profile.situation, profile.definition].find(safe);
  hints.push(clue || 'Think of a ' + entry.pos.toLowerCase() + '.');
  const example = entry.example;
  const context = english ? listening ? prompt.cue : example?.sentence : example?.translation;
  if (context && (!listening || english) && (listening && english || safe(context))) hints.push(context);
  const letters = Array.from(target).filter(c => /\p{L}/u.test(c));
  if (letters.length > 1) {
    const mask = target.replace(/\p{L}/gu, (letter, index) => index === 0 ? letter : '＿');
    hints.push(mask);
  } else if (target) hints.push('One letter.');
  const distractor = prompt.choices && prompt.choices.length > 2
    ? prompt.choices.find(choice => gradeAnswer(choice, prompt.answers) === 'incorrect') : undefined;
  const unique = [...new Set(hints)];
  if (unique.length > 3) unique.splice(1, unique.length - 3);
  return { hints: unique, distractor };
}
