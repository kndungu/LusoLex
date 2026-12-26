import { expect, it } from 'vitest';
import { exerciseMode, needsLanguageRetry } from './exercise-cue';
import { practice } from './practice';
import { makePrompt } from './study';

const entry = { ...practice.entries[0], lemma: 'água', accepted: ['água'], gloss: 'water' };
for (const suffix of ['', '-pt-PT'] as const) {
  it('distinguishes listening tasks and preserves normal grading ' + (suffix || 'pt-BR'), () => {
    const meaning = makePrompt(entry, `listening-meaning${suffix}`, practice);
    const dictation = makePrompt(entry, `listening${suffix}`, practice);
    expect(exerciseMode(meaning)).toBe('meaning');
    expect(exerciseMode(dictation)).toBe('dictation');
    expect(needsLanguageRetry(meaning, entry, 'Água!')).toBe(true);
    expect(needsLanguageRetry(dictation, entry, 'water')).toBe(true);
    expect(needsLanguageRetry(dictation, entry, 'agua')).toBe(false);
    expect(needsLanguageRetry(meaning, entry, 'fire')).toBe(false);
    expect(needsLanguageRetry({ ...meaning, answers: ['água'] }, entry, 'água')).toBe(false);
    expect(needsLanguageRetry({ ...dictation, choices: ['água','agua'] }, entry, 'water')).toBe(false);
    expect(needsLanguageRetry({ ...meaning, reference: 'vamos', cue: 'Nós vamos sair.' }, entry, 'vamos')).toBe(true);
  });
}
