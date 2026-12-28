import { expect, it } from 'vitest';
import { indexRecordings, pronunciationFor, speakerVariation, releases, isGoogleRecording, alternatePronunciations } from './pronunciations';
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
  expect(pronunciationFor({...sample,sense:'cdd-br-agua-water',locale:'pt-BR'})).toBeDefined();
});

it('keeps alternate releases from replacing the primary reference',()=>{
  expect(indexRecordings([sample,{...sample,role:'alternate',revision:2,speaker:'B'}])(sample)).toEqual(sample);
  expect([0,1,3,6].map(speakerVariation)).toEqual([0,1,2,3]);
});

it('prefers a validated Google reference even when originally catalogued as an alternate', () => {
  const google = {...sample, speaker:'pt-PT-Wavenet-E', role:'alternate' as const, revision:2};
  const newerLegacy = {...sample, revision:3};
  expect(indexRecordings([newerLegacy,google])(sample)).toEqual(google);
  expect(indexRecordings([newerLegacy,google])({...sample,locale:'pt-BR'})).toBeUndefined();
  const reference = {...google, role:'primary' as const, revision:4};
  expect(indexRecordings([newerLegacy,reference,google])(sample)).toEqual(reference);
});

it('never selects a legacy voice when an exact Google release exists in the catalogue', () => {
  for (const google of releases.filter(isGoogleRecording)) {
    const reference=pronunciationFor(google);
    expect(isGoogleRecording(reference)).toBe(true);
    for (const variant of alternatePronunciations(google)) {
      expect(isGoogleRecording(variant)).toBe(true);
      expect(variant.sha256).not.toBe(reference?.sha256);
    }
  }
});
