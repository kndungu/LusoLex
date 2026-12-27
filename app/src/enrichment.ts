import type { Entry, Pack } from './pack';
import { additionalExamples, canProduce, imageForEntry, isStudyReady, makePrompt, pictureEligible } from './study.ts';
import { curatedTeachingProfile } from './teaching.ts';

export function missingEnrichment(entry: Entry, pack: Pack): string[] {
  const profile = curatedTeachingProfile(entry);
  const missing: string[] = [];
  if (!isStudyReady(entry, pack)) return ['study-readiness'];
  const examples = new Set([entry.example, ...additionalExamples(entry)].filter(Boolean).map(example => example!.sentence));
  if (examples.size < 3) missing.push('three-original-examples');
  if ((makePrompt(entry, 'meaning', pack, { scaffold: true, textChoices: true }).choices?.length ?? 0) < 4) missing.push('three-distractors');
  if (canProduce(entry) && !profile.contextualProduction) {
    if (makePrompt(entry, 'production-native', pack, { repetition: 2 }).format !== 'definition') missing.push('portuguese-definition');
    if (makePrompt(entry, 'production-native', pack, { repetition: 3 }).format !== 'situation') missing.push('situational-recall');
  }
  if (!profile.semanticClue) missing.push('semantic-clue');
  if (!profile.pronunciationClue) missing.push('pronunciation-clue');
  if (!profile.grammar) missing.push('grammar');
  if (!profile.combinations?.length) missing.push('combinations');
  if (!profile.confusions?.length && !profile.hints?.length) missing.push('mistake-guidance');
  const strategies = new Set([profile.memoryAid, profile.grammar, profile.definition, ...profile.hints ?? [],
    ...profile.confusions?.map(confusion => confusion.distinction) ?? []].filter(Boolean));
  if (strategies.size < 2) missing.push('varied-memory-strategies');
  if (!profile.explanation) missing.push('teaching-explanation');
  if (pictureEligible(entry) && !imageForEntry(entry)) missing.push('concrete-word-illustration');
  return missing;
}
