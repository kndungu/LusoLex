import type { Entry, Pack } from './pack';
import visualPlan from '../../media/source-pack-visual-plan.json' with { type: 'json' };
import sharedVisualCatalog from '../../media/shared-visuals.json' with { type: 'json' };
import { teachingProfile } from './teaching.ts';

const plannedVisuals = new Set(visualPlan.collections.flatMap(pack => pack.visual_candidates.map(candidate => candidate.id)));
const sharedVisuals: Record<string, unknown> = sharedVisualCatalog.entries;
export type MissingRequirement = 'reviewed-meaning' | 'original-example' | 'verified-ipa' | 'word-audio' | 'example-audio' | 'illustration' | 'comparison-audio' | 'teaching-profile';

export function missingCardRequirements(entry: Entry, pack: Pick<Pack, 'kind'>): MissingRequirement[] {
  // The explicitly labelled built-in demo uses original text and optional device speech.
  if (pack.kind === 'practice') return [];
  if (pack.kind === 'draft' || entry.pos.toLowerCase() === 'unreviewed' || !entry.gloss.trim()) return ['reviewed-meaning'];
  const missing: MissingRequirement[] = [];
  const { comparison, example, pronunciation, media } = entry;
  if (!example) missing.push('original-example');
  if (!pronunciation || pronunciation.status !== 'verified') missing.push('verified-ipa');
  if (!media.word_audio) missing.push('word-audio');
  if (!media.example_audio) missing.push('example-audio');
  if (!media.image && !sharedVisuals[entry.id] && (plannedVisuals.has(entry.id) || !media.no_image_reason)) missing.push('illustration');
  if (comparison?.production && !(comparison.pronunciation && comparison.word_audio && comparison.example_audio)) missing.push('comparison-audio');
  const teaching = teachingProfile(entry);
  if (!teaching.explanation || !teaching.examples?.length) missing.push('teaching-profile');
  return missing;
}
