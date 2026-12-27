import { z } from 'zod';
import manifest from '../../media/pronunciations.json' with { type: 'json' };
import complete from '../../media/shared-complete-cards.json' with { type: 'json' };

const recording = z.object({
  sense: z.string().min(1), locale: z.enum(['pt-BR', 'pt-PT']),
  kind: z.enum(['word', 'example']), text: z.string().min(1),
  role: z.enum(["primary","alternate"]).optional(),
  speaker: z.string().min(1), revision: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  timings: z.array(z.object({word:z.string(),start:z.number().nonnegative(),end:z.number().positive()})).optional(),
  path: z.string().regex(/^media\/daily\/\d{4}-\d{2}-\d{2}\/[a-z0-9-]+\/audio\.mp3$/),
}).strict();
type Recording = z.infer<typeof recording>;
export const releases = z.object({ schemaVersion: z.literal(1), recordings: z.array(recording) }).strict().parse(manifest).recordings;
function key(r: Pick<Recording, 'sense' | 'locale' | 'text' | 'kind'>) {
  return JSON.stringify([r.sense,r.locale,r.kind,r.text.normalize('NFC').trim()]);
}
export function indexRecordings(rows: Recording[]) {
  const index = new Map<string,Recording>();
  const revisions = new Set<string>();
  for (const row of rows) {
    const id = key(row);
    const version = id + ':' + row.revision;
    if (revisions.has(version)) throw new Error('Duplicate pronunciation revision');
    revisions.add(version);
    if (row.role !== "alternate" && (index.get(id)?.revision ?? -1) < row.revision) index.set(id,row);
  }
  return (query: Parameters<typeof key>[0]) => index.get(key(query));
}
const base = Object.values(complete.entries).flatMap(card =>
  (['word','example'] as const).map(kind => ({
    ...card[kind], kind, sense: card.entry.id, locale: z.enum(['pt-BR','pt-PT']).parse(card.entry.locale),
    text: kind === 'word' ? card.entry.lemma : card.entry.example.sentence,
    speaker: 'Original', revision: 0,
  })));
export const pronunciationFor = indexRecordings([...base,...releases]);


const alternateIndex = new Map<string,Map<string,Recording>>();
for (const row of releases) {
  if (row.role!=='alternate') continue;
  const identity=key(row);
  const speakers=alternateIndex.get(identity) ?? new Map<string,Recording>();
  if ((speakers.get(row.speaker)?.revision ?? -1)<row.revision) speakers.set(row.speaker,row);
  alternateIndex.set(identity,speakers);
}
export function alternatePronunciations(query: Parameters<typeof key>[0]) {
  return [...(alternateIndex.get(key(query))?.values() ?? [])];
}
export function speakerVariation(streak:number) {
  return streak>=6 ? 3 : streak>=3 ? 2 : streak>=1 ? 1 : 0;
}
