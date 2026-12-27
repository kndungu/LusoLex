import { expect, it } from 'vitest';
import { indexRecordings, pronunciationFor, speakerVariation } from './pronunciations';
const sample = { sense: 'water', locale: 'pt-PT', text: 'água', kind: 'word', revision: 1,
  sha256: 'a'.repeat(64), speaker: 'A', path: 'media/daily/2026-12-27/water/audio.mp3' } as const;
it('keeps the newest release for exactly the requested sense, dialect, text and role', () => {
  const latest = { ...sample, speaker:'B', revision: 2, sha256:'b'.repeat(64) };
  const lookup = indexRecordings([latest,sample]);
  expect(lookup({...sample,text:'água'.normalize('NFD')})).toEqual(latest);
  for (const change of [{locale:'pt-BR'}, {text:'agua'}, {sense:'other'}, {kind:'example'}] as const)
    expect(lookup({...sample,...change})).toBeUndefined();
  expect(()=>indexRecordings([sample,sample])).toThrow('Duplicate');
});
it('indexes the existing shared pronunciation library',()=>{
  expect(pronunciationFor({...sample,sense:'cdd-br-agua-water',locale:'pt-BR'})?.revision).toBe(0);
});

it('keeps alternate releases from replacing the primary reference',()=>{
  expect(indexRecordings([sample,{...sample,role:'alternate',revision:2,speaker:'B'}])(sample)).toEqual(sample);
  expect([0,1,3,6].map(speakerVariation)).toEqual([0,1,2,3]);
});
