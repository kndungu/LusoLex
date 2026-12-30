import { releases, pronunciationFor } from './pronunciations.ts';
import { z } from 'zod';
import { entrySchema, type Entry, type Pack, type Locale } from './pack.ts';
import catalog from '../../media/shared-complete-cards.json' with { type: 'json' };

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const audio = z.object({ sha256: digest, path: z.string().regex(/^media\/daily\/\d{4}-\d{2}-\d{2}\/[a-z0-9-]+\/audio\.mp3$/) }).strict();
const image = z.object({ sha256: digest, path: z.string().regex(/^media\/daily\/\d{4}-\d{2}-\d{2}\/[a-z0-9-]+\/runtime\.webp$/) }).strict();
export const sharedCompleteCardSchema = z.object({
  entry: entrySchema.pick({ id: true, lemma: true, gloss: true, pos: true, locale: true, example: true, pronunciation: true, accepted: true }).required({ example: true, pronunciation: true }),
  word: audio, example: audio, image: image.optional(), contextReason: z.string().max(500).optional(),
}).strict().refine(card => Boolean(card.image || card.contextReason));
export const sharedCompleteCatalogSchema = z.object({ schemaVersion: z.literal(1), entries: z.record(z.string(), sharedCompleteCardSchema) }).strict().refine(catalog => Object.entries(catalog.entries).every(([key, card]) => key === `${card.entry.id}:${card.entry.locale}`), 'Mismatched shared sense key');
import originalExamples from '../../media/original-examples.json' with { type: 'json' };
const originalExamplesBySense = z.object({ schemaVersion: z.literal(1), entries: z.record(z.string(), entrySchema.pick({ lemma: true, example: true }).required({ example: true })) }).parse(originalExamples).entries;

const cards = sharedCompleteCatalogSchema.parse(catalog).entries;
const audioDays = new Map(Object.values(cards).flatMap(card => [card.word, card.example].map(asset => [asset.sha256, asset.path.split('/')[2]] as const)));
for (const asset of releases) {
  const date=asset.path.split('/')[2];
  const cloud=asset.path.split('/')[3].startsWith('google-');
  audioDays.set(asset.sha256,cloud ? 'google-'+date+'-'+asset.sha256[0] : date);
}
export function sharedAudioBundle(digest: string) {
  const date = audioDays.get(digest);
  return date ? `shared-media/audio-${date}.json` : undefined;
}
export const sharedAudioDigest = (id?: string) => /^(?:shared|published)-audio:([a-f0-9]{64})$/.exec(id ?? '')?.[1];

export function enrichSharedEntry(entry: Entry, locale: Locale): Entry {
  const card = cards[`${entry.id}:${locale}`];
  if (!card || card.entry.lemma.toLocaleLowerCase('pt') !== entry.lemma.toLocaleLowerCase('pt')) return entry;
  if (entry.media.word_audio && entry.media.example_audio && entry.pronunciation && entry.example) {
    if (!entry.media.image && card.image) return { ...entry, media: { ...entry.media, image: `shared-visual:${card.image.sha256}` } };
    return entry;
  }
  const example = entry.example ?? card.entry.example;
  const matchingExample = example.sentence === card.entry.example.sentence;
  return { ...entry, example, pronunciation: entry.pronunciation ?? card.entry.pronunciation,
    media: { ...entry.media, word_audio: entry.media.word_audio ?? `shared-audio:${card.word.sha256}`,
      example_audio: entry.media.example_audio ?? (matchingExample ? `shared-audio:${card.example.sha256}` : undefined),
      image: entry.media.image ?? (card.image ? `shared-visual:${card.image.sha256}` : undefined), no_image_reason: entry.media.no_image_reason ?? card.contextReason } };
}
export function enrichSharedPack(pack: Pack): Pack {
  if (pack.kind === 'practice' || pack.kind === 'draft') return pack;
  const audioLocales = { ...pack.sourceAudioLocales };
  const entries = pack.entries.map(entry => {
    const locale = pack.sourceAudioLocales?.[entry.id] ?? (pack.kind === 'source' ? pack.locale : entry.locale);
    let enriched = enrichSharedEntry(entry, locale);
    const teaching = originalExamplesBySense[`${entry.id}:${locale}`];
    if (!enriched.example && teaching?.lemma === enriched.lemma) enriched = { ...enriched, example: teaching.example };
    if (!enriched.media.word_audio || (enriched.example && !enriched.media.example_audio)) {
      const word = pronunciationFor({sense:entry.id,locale,kind:'word',text:enriched.lemma});
      const example = enriched.example ? pronunciationFor({sense:entry.id,locale,kind:'example',text:enriched.example.sentence}) : undefined;
      const wordAudio = enriched.media.word_audio ?? (word && 'shared-audio:'+word.sha256);
      const exampleAudio = enriched.media.example_audio ?? (example && 'shared-audio:'+example.sha256);
      if (wordAudio !== enriched.media.word_audio || exampleAudio !== enriched.media.example_audio)
        enriched = {...enriched,media:{...enriched.media,word_audio:wordAudio,example_audio:exampleAudio}};
    }
    if (pack.kind === 'source' && enriched !== entry && enriched.media.word_audio) audioLocales[entry.id] = locale;
    return enriched;
  });
  return entries.every((entry,index) => entry === pack.entries[index]) ? pack : { ...pack, entries, ...(pack.kind === 'source' ? { sourceAudioLocales: audioLocales } : {}) };
}

// Construct a course from the same sense records used for enrichment.
export function sharedBrazilianEntries(): Entry[] {
  return Object.values(cards).filter(card => card.entry.locale === 'pt-BR').map(({entry}) =>
    enrichSharedEntry({...entry, register:'Neutral', forms:[entry.lemma], media:{}}, 'pt-BR'));
}
