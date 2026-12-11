import { z } from 'zod';
import { digest, localeSchema, type Entry, type Locale, type Pack } from './pack';

const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
const sourceType = z.enum(['song', 'poem', 'text', 'subtitles', 'epub', 'pdf', 'image', 'audio']);
const time = z.int().nonnegative();
export const sourceDocumentSchema = z.object({
  type: sourceType,
  extractor: z.string().max(200).optional(),
  segments: z.array(z.object({
    text: z.string().min(1).max(4000),
    location: z.discriminatedUnion('type', [
      z.object({ type: z.literal('line'), number: z.int().positive() }),
      z.object({ type: z.literal('time'), start: time, end: time }).refine(({ start, end }) => end > start),
      z.object({ type: z.literal('page'), number: z.int().positive() }),
      z.object({ type: z.literal('chapter'), number: z.int().positive() }),
      z.object({ type: z.literal('region'), x: time, y: time, width: z.int().positive(), height: z.int().positive(),
        confidence: z.number().min(0).max(100) }),
    ]),
  })).min(1).max(3000),
});
export type SourceDocument = z.infer<typeof sourceDocumentSchema>;
export type SourceType = z.infer<typeof sourceType>;
export const sourceLabels: Record<SourceType, string> = { song: 'Song', poem: 'Poem', text: 'Plain text', subtitles: 'Subtitles',
  epub: 'EPUB book', pdf: 'PDF document', image: 'Image or photo', audio: 'Audio or video recording' };
export const SOURCE_MAX_BYTES = 100_000;

const anchorSchema = z.object({ segment: z.int().nonnegative(), start: z.int().nonnegative(), end: z.int().positive() })
  .refine(({ start, end }) => end > start);
export const sourceCardsSchema = z.array(z.object({
  anchors: z.array(anchorSchema).min(1).max(3000),
  sense: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('canonical'), id: identifier, packKey: z.string().max(145) }),
    z.object({ kind: z.literal('draft'), id: identifier, word: z.string().min(1).max(150), meaning: z.string().min(1).max(150) }),
  ]),
})).min(1).max(250);

export type SourceCard = z.infer<typeof sourceCardsSchema>[number];
export type Anchor = z.infer<typeof anchorSchema>;
export type LexiconSense = { entry: Entry; packKey: string };
export type SourceCandidate = { word: string; anchors: Anchor[]; senses: LexiconSense[] };
export type SourceMap = { document: SourceDocument; cards: SourceCard[] };
export const sourceReleaseSchema = z.object({
  collection_id: z.string().regex(/^source-[a-f0-9]{64}$/),
  pack_key: z.string().regex(/^source-[a-f0-9]{64}@1\.0\.[0-9]+$/),
  source_id: z.string().regex(/^[a-f0-9]{64}$/),
  title: z.string().trim().min(1).max(200),
  locale: localeSchema,
  entry_count: z.int().min(1).max(250),
  current_release: z.boolean(),
});
export type SourceRelease = z.infer<typeof sourceReleaseSchema>;

export async function hashSource(value: unknown) {
  function canonical(data: unknown): unknown {
    if (Array.isArray(data)) return data.map(canonical);
    if (data && typeof data === 'object') {
      return Object.fromEntries(Object.entries(data).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([key, item]) => [key, canonical(item)]));
    }
    return data;
  }
  return digest(new TextEncoder().encode(JSON.stringify(canonical(value))).buffer);
}

function timecode(value: string) {
  const match = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value);
  if (!match) return NaN;
  return ((Number(match[1] ?? 0) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 + Number(match[4]);
}

export type TextSourceType = Exclude<SourceType, 'epub' | 'pdf' | 'image' | 'audio'>;

export function importSource(type: TextSourceType, input: string): SourceDocument {
  if (new TextEncoder().encode(input).byteLength > SOURCE_MAX_BYTES) throw new Error('Use up to 100 KB per text import.');
  const text = input.normalize('NFC').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (type !== 'subtitles') {
    return sourceDocumentSchema.parse({ type, segments: text.split('\n').flatMap((line, index) =>
      line.trim() ? [{ text: line, location: { type: 'line', number: index + 1 } }] : []) });
  }

  const segments = [];
  for (const block of text.split(/\n(?:[ \t]*\n)+/)) {
    const lines = block.trim().split('\n');
    if (/^(WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue;
    if (!lines[0]) continue;
    const timing = lines.findIndex((line) => line.includes('-->'));
    const times = timing >= 0 && /^\s*(\S+)\s+-->\s+(\S+)/.exec(lines[timing]);
    if (!times) throw new Error('A subtitle cue is missing its start or end time.');
    const start = timecode(times[1]);
    const end = timecode(times[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) {
      throw new Error('A subtitle cue has an invalid time range.');
    }
    const cue = lines.slice(timing + 1).join('\n').replace(/<[^<>]+>/g, '').trim();
    if (cue) segments.push({ text: cue, location: { type: 'time', start, end } });
  }
  return sourceDocumentSchema.parse({ type, segments });
}

const words = (text: string) => [...text.matchAll(/[\p{L}\p{M}]+(?:[-’'][\p{L}\p{M}]+)*/gu)];
const normalized = (word: string) => word.normalize('NFC').toLocaleLowerCase('pt').replaceAll('’', "'");
const limit = 8;

export function proposeSourceCards(source: SourceDocument, lexicon: LexiconSense[], locale: Locale): SourceCandidate[] {
  const forms = new Map<string, Map<string, LexiconSense>>();
  for (const sense of lexicon) {
    if (sense.entry.locale !== locale) continue;
    for (const form of [sense.entry.lemma, ...sense.entry.forms]) {
      const phrase = words(form).map((token) => normalized(token[0])).join(' ');
      if (!phrase) continue;
      const matches = forms.get(phrase) ?? new Map<string, LexiconSense>();
      matches.set(sense.entry.id, sense);
      forms.set(phrase, matches);
    }
  }

  const candidates = new Map<string, SourceCandidate>();
  function add(key: string, word: string, anchor: Anchor, matches?: Map<string, LexiconSense>) {
    if (word.length > 150) return;
    if (!matches || matches.size > 1) key += `:${anchor.segment}`;
    const existing = candidates.get(key);
    if (existing) { if (existing.anchors.length < 3000) existing.anchors.push(anchor); return; }
    candidates.set(key, { word, anchors: [anchor], senses: [...(matches?.values() ?? [])] });
  }
  for (const [segment, { text }] of source.segments.entries()) {
    const tokens = words(text);
    for (const [index, token] of tokens.entries()) {
      const key = normalized(token[0]);
      add(key, token[0], { segment, start: token.index, end: token.index + token[0].length }, forms.get(key));
      let phrase = key;
      for (let next = index + 1; next < Math.min(index + limit, tokens.length); next++) {
        const previous = tokens[next - 1];
        const target = tokens[next];
        if (!/^\s+$/.test(text.slice(previous.index + previous[0].length, target.index))) break;
        phrase += ' ' + normalized(target[0]);
        const matches = forms.get(phrase);
        if (matches) {
          const end = target.index + target[0].length;
          add(phrase, text.slice(token.index, end), { segment, start: token.index, end }, matches);
        }
      }
    }
  }
  return [...candidates.values()].sort((a, b) => a.anchors[0].segment - b.anchors[0].segment
    || a.anchors[0].start - b.anchors[0].start || b.word.length - a.word.length);
}

export async function materializeSourcePack(release: SourceRelease, source: SourceDocument, selection: SourceCard[],
  resolveSense: (packKey: string, entryId: string) => Entry | undefined): Promise<Pack> {
  const cards = sourceCardsSchema.parse(selection);
  if (cards.length !== release.entry_count || !release.pack_key.startsWith(release.collection_id + '@')
    || await hashSource(source) !== release.source_id) throw new Error('Source pack verification failed.');
  const seen = new Set<string>();
  const entries = cards.map(({ sense, anchors }): Entry => {
    if (seen.has(sense.id)) throw new Error('A pack cannot contain the same meaning twice.');
    seen.add(sense.id);
    for (const anchor of anchors) {
      if (anchor.end > (source.segments[anchor.segment]?.text.length ?? 0)) throw new Error('A source reference is invalid.');
    }
    if (sense.kind === 'draft') {
      if (!/^draft-[a-f0-9]{64}$/.test(sense.id)) throw new Error('Invalid draft meaning ID.');
      return { id: sense.id, lemma: sense.word, gloss: sense.meaning, locale: release.locale,
        pos: 'Unreviewed', register: 'Unreviewed', forms: [], accepted: [sense.meaning], media: {}, frequency: anchors.length };
    }
    const entry = resolveSense(sense.packKey, sense.id);
    if (!entry || entry.locale !== release.locale) throw new Error('A shared lexicon entry is unavailable.');
    const { distractors: _distractors, first_ms: _first, token_frequency: _tokens, ...shared } = entry;
    return { ...shared, frequency: anchors.length };
  });
  return { key: release.pack_key, id: release.collection_id, version: release.pack_key.split('@')[1], title: release.title,
    kind: 'source', locale: release.locale, edition: sourceLabels[source.type], entries, coverage: [],
    sourceHash: release.source_id, manifestHash: await hashSource({ release: release.pack_key, title:release.title,
      locale:release.locale, source:release.source_id, cards }),
  };
}
