import { z } from 'zod';
import { teachingProfileSchema, type Entry } from './pack.ts';
import profiles from '../../media/teaching-profiles.json' with { type: 'json' };

export const teachingCatalogSchema = z.object({ schemaVersion: z.literal(1), entries: z.record(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/), teachingProfileSchema) }).strict();
const library = teachingCatalogSchema.parse(profiles).entries;
export function curatedTeachingProfile(entry: Pick<Entry, 'id' | 'teaching'>) { return { ...library[entry.id], ...entry.teaching }; }
export function teachingProfile(entry: Entry) {
  // A baseline teaching profile is assembled from reviewed lexical material already in the card.
  return { explanation: entry.usage_note ?? entry.gloss, examples: entry.example ? [entry.example] : undefined,
    hints: [`The dictionary form begins with ${entry.lemma.slice(0, 1)}.`], ...curatedTeachingProfile(entry) };
}
