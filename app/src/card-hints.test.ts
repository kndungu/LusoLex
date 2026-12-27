import { expect, it } from 'vitest';
import { alternativeFeedback, cardHints, productionClue } from './card-hints';
import { practice } from './practice';
import { makePrompt } from './study';

const entry = { ...practice.entries[0], id:'cdd-expr-a-gente', lemma:'a gente', pos:'expression',
  accepted:['a gente'], gloss:'we', example:{sentence:'A gente decidiu ir.',answer:'A gente',translation:'We decided to go.'},
  comparison:{...practice.entries[3].comparison!,lemma:'nós',accepted:['nós']} };

it('disambiguates both translations of we and offers a retry for the other form', () => {
  const br = makePrompt(entry,'production-native',practice);
  const pt = makePrompt(entry,'production',practice);
  expect(productionClue(entry,br)?.direction).toContain('two-word');
  expect(productionClue(entry,pt)?.direction).toContain('one-word');
  const hints = cardHints(entry,br).hints;
  expect(hints).toHaveLength(3);
  expect(hints.join(' ')).not.toMatch(/a gente|We decided/i);
  expect(hints[1]).toContain('___ vai');
  expect(hints[2]).toBe('a g＿＿＿＿');
  expect(cardHints(entry,pt).hints[1]).toContain('___ vamos');
  expect(alternativeFeedback(entry,br,'Nós')).toContain('also means');
  expect(alternativeFeedback(entry,pt,'a gente')).toContain('also means');
  expect(alternativeFeedback(entry,br,'a gente')).toBeUndefined();
  expect(alternativeFeedback(entry,br,'eles')).toBeUndefined();
});

it('uses a blank in place of the target instead of repeating visible English', () => {
  const word = practice.entries[0];
  const hints = cardHints(word, makePrompt(word,'production-native',practice)).hints;
  expect(hints).toContain('A ___ está aberta.');
  expect(hints.join(' ')).not.toMatch(/janela|The window is open/i);
});
