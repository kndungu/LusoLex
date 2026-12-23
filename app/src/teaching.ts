import { z } from 'zod';
import { teachingProfileSchema, type Entry } from './pack';
import profiles from '../../media/teaching-profiles.json' with { type: 'json' };

export const teachingCatalogSchema = z.object({ schemaVersion: z.literal(1), entries: z.record(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/), teachingProfileSchema) }).strict();
const library = teachingCatalogSchema.parse(profiles).entries;
export function teachingProfile(entry: Entry) { return { ...library[entry.id], ...entry.teaching }; }
