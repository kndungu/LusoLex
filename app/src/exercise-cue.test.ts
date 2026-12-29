import { expect, it } from 'vitest';
import { exerciseMode, expectedDialect, needsLanguageRetry } from './exercise-cue';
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

it('labels the required lexical variant, even when both use the same English meaning', () => {
  const bus = practice.entries.find(entry => entry.id === 'demo-onibus')!;
  expect(expectedDialect(bus, makePrompt(bus, 'production-native', practice))).toBe('pt-BR');
  expect(expectedDialect(bus, makePrompt(bus, 'production', practice))).toBe('pt-PT');
  expect(expectedDialect(bus, makePrompt(bus, 'context', practice))).toBe('pt-BR');
  expect(expectedDialect(bus, makePrompt(bus, 'listening', practice))).toBe('pt-BR');
  expect(expectedDialect(bus, makePrompt(bus, 'meaning', practice))).toBeUndefined();
  expect(expectedDialect(entry, makePrompt(entry, 'production-native', practice))).toBeUndefined();
  const shared = {...bus, comparison: {...bus.comparison!, lemma: bus.lemma, accepted: [bus.lemma]}};
  expect(expectedDialect(shared, makePrompt(shared, 'production-native', practice))).toBeUndefined();
  const either = {...makePrompt(bus, 'production-native', practice), answers: [bus.lemma, 'autocarro']};
  expect(expectedDialect(bus, either)).toBeUndefined();
});
