import { z } from 'zod';
import { digest, localeSchema, packCoverSchema, type Entry, type Locale, type Pack, type SourceStudyContext } from './pack';
import { isStudyReady } from './study';

const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
const sourceType = z.enum(['song', 'poem', 'text', 'subtitles', 'epub', 'pdf', 'image', 'audio']);
const time = z.int().nonnegative();
export const sourceDocumentSchema = z.object({
  type: sourceType,
  cover: packCoverSchema.optional(),
  excludedTerms: z.array(z.string().trim().min(1).max(150)).max(100).optional(),
  vocabularyMode: z.enum(['curated', 'extract']).optional(),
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
// Older editorial releases predate vocabularyMode. Their examples are teaching
// material, and only the explicitly selected anchors belong to the collection.
export function isCuratedSource(document: SourceDocument) {
  return document.vocabularyMode === 'curated' || document.extractor?.startsWith('Original vocabulary study examples') === true
    || document.cover === 'vitoria-sc' || document.cover === 'sporting-chant' || document.cover === 'sporting-march';
}
export type SourceType = z.infer<typeof sourceType>;
export const sourceLabels: Record<SourceType, string> = { song: 'Song', poem: 'Poem', text: 'Plain text', subtitles: 'Subtitles',
  epub: 'EPUB book', pdf: 'PDF document', image: 'Image or photo', audio: 'Audio or video recording' };
export const SOURCE_MAX_BYTES = 100_000;
export const SOURCE_CARD_LIMIT = 250;
export const pendingSourceMeaning = 'Meaning needs review';

const anchorSchema = z.object({ segment: z.int().nonnegative(), start: z.int().nonnegative(), end: z.int().positive() })
  .refine(({ start, end }) => end > start);
export const sourceCardsSchema = z.array(z.object({
  anchors: z.array(anchorSchema).min(1).max(3000),
  sense: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('canonical'), id: identifier, packKey: z.string().max(145),
      identityLocale: localeSchema.optional() }),
    z.object({ kind: z.literal('draft'), id: identifier, word: z.string().min(1).max(150), meaning: z.string().min(1).max(150) }),
  ]),
})).min(1).max(SOURCE_CARD_LIMIT);

export type SourceCard = z.infer<typeof sourceCardsSchema>[number];
export type Anchor = z.infer<typeof anchorSchema>;
export type LexiconSense = { entry: Entry; packKey: string; general?: boolean };
export type SourceCandidate = { word: string; anchors: Anchor[]; senses: LexiconSense[]; preferredId?: string };
export type SourceMap = { document: SourceDocument; cards: SourceCard[] };
export const sourceReleaseSchema = z.object({
  collection_id: z.string().regex(/^source-[a-f0-9]{64}$/),
  pack_key: z.string().regex(/^source-[a-f0-9]{64}@1\.0\.[0-9]+$/),
  source_id: z.string().regex(/^[a-f0-9]{64}$/),
  title: z.string().trim().min(1).max(200),
  locale: localeSchema,
  entry_count: z.int().min(1).max(SOURCE_CARD_LIMIT),
  current_release: z.boolean(),
  cover: packCoverSchema.nullish().catch(undefined),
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
  if (isCuratedSource(source)) return [];
  const excluded = new Set(source.excludedTerms?.map(normalized));
  const forms = new Map<string, Map<string, LexiconSense>>();
  for (const sense of lexicon) {
    const { entry } = sense;
    if (/^proper noun$/i.test(entry.pos)) continue;
    if (!sense.general && entry.locale !== locale && /slang|vulgar|regional|colloquial/i.test(entry.register)) continue;
    const comparison = locale === 'pt-PT' && entry.locale === 'pt-BR' ? entry.comparison : undefined;
    for (const form of [entry.lemma, ...entry.forms, ...(comparison ? [comparison.lemma, ...comparison.accepted] : [])]) {
      const phrase = words(form).map((token) => normalized(token[0])).join(' ');
      if (!phrase) continue;
      const matches = forms.get(phrase) ?? new Map<string, LexiconSense>();
      matches.set(sense.entry.id, sense);
      forms.set(phrase, matches);
    }
  }

  const candidates = new Map<string, SourceCandidate>();
  function add(key: string, word: string, anchor: Anchor, matches?: Map<string, LexiconSense>) {
    if (word.length > 150 || excluded.has(key)) return;
    const options = [...(matches?.values() ?? [])];
    const sameVariety = options.filter((sense) => !sense.general && sense.entry.locale === locale);
    const shared = options.filter((sense) => !sense.general && sense.entry.locale !== locale);
    const senses = sameVariety.length ? sameVariety : shared.length ? shared : options;
    if (senses.length !== 1) key += `:${anchor.segment}`;
    const existing = candidates.get(key);
    if (existing) { if (existing.anchors.length < 3000) existing.anchors.push(anchor); return; }
    const preferredId = senses.length > 1 ? contextualMatch(source.segments[anchor.segment].text, word, senses) : undefined;
    candidates.set(key, { word, anchors: [anchor], senses, preferredId });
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

export type SourcePick = { id: string; meaning?: string };
export type KeyedSourceCandidate = SourceCandidate & { key: string };
export const pendingSourcePick = ':pending';

export function sourceCandidates(document: SourceDocument, lexicon: LexiconSense[], locale: Locale): KeyedSourceCandidate[] {
  return proposeSourceCards(document, lexicon, locale).map((candidate) => {
    const { segment, start, end } = candidate.anchors[0];
    return { ...candidate, key: `${segment}:${start}:${end}` };
  });
}
const commonUnmatchedWords = new Set(
  'a ao aos as com da das de do dos e em é na nas no nos o os ou para pela pelas pelo pelos por que se um uma uns umas'.split(' '),
);

function contextualMatch(text: string, word: string, senses: LexiconSense[]) {
  const ignored = new Set(words(word).map(([part]) => normalized(part)));
  const context = new Set(words(text).map(([part]) => normalized(part))
    .filter((token) => !ignored.has(token) && !commonUnmatchedWords.has(token)));
  const scores = senses.map(({ entry }) => {
    const example = new Set(words(entry.example?.sentence ?? '').map(([part]) => normalized(part)));
    return { id: entry.id, score: [...context].filter((token) => example.has(token)).length };
  }).sort((a, b) => b.score - a.score);
  return scores[0].score >= 2 && scores[0].score > scores[1].score ? scores[0].id : undefined;
}

function pickGroup(candidate: SourceCandidate, pick: SourcePick) {
  if (pick.id === pendingSourcePick) return `pending:${normalized(candidate.word)}`;
  if (pick.id === 'draft') return `draft:${candidate.word.toLocaleLowerCase('pt')}:${pick.meaning?.trim() ?? ''}`;
  return pick.id;
}

export function automaticSourcePicks(candidates: KeyedSourceCandidate[], limit = SOURCE_CARD_LIMIT) {
  const groups = new Map<string, { first: number; count: number; priority: number; rows: [string, SourcePick][] }>();
  for (const [index, candidate] of candidates.entries()) {
    const match = candidate.senses.length === 1 ? candidate.senses[0]
      : candidate.senses.find(({ entry }) => entry.id === candidate.preferredId);
    if (!candidate.senses.length && commonUnmatchedWords.has(normalized(candidate.word))) continue;
    const pick = { id: match?.entry.id ?? pendingSourcePick };
    const key = pickGroup(candidate, pick);
    const priority = match ? (isStudyReady(match.entry, { kind: 'source' }) ? 2 : 1) : 0;
    const group = groups.get(key) ?? { first: index, count: 0, priority, rows: [] };
    group.count += candidate.anchors.length;
    group.rows.push([candidate.key, pick]);
    groups.set(key, group);
  }
  const ranked = [...groups.values()].sort((a, b) => b.priority - a.priority
    || b.count - a.count || a.first - b.first);
  if (!ranked.length && candidates.length) {
    ranked.push({ first: 0, count: candidates[0].anchors.length, priority: 0, rows: [[candidates[0].key, { id: pendingSourcePick }]] });
  }
  const included = ranked.slice(0, limit);
  return {
    picks: Object.fromEntries(included.flatMap(({ rows }) => rows)) as Record<string, SourcePick>,
    omitted: ranked.length - included.length,
  };
}

export function countSourcePicks(candidates: KeyedSourceCandidate[], picks: Record<string, SourcePick>) {
  return new Set(candidates.flatMap((candidate) => {
    const pick = picks[candidate.key];
    return pick?.id ? [pickGroup(candidate, pick)] : [];
  })).size;
}

export async function buildSourceSelection(
  source: SourceDocument, candidates: KeyedSourceCandidate[], picks: Record<string, SourcePick>, locale: Locale,
): Promise<SourceCard[]> {
  const sourceId = await hashSource(source);
  const grouped = new Map<string, SourceCard>();
  for (const candidate of candidates) {
    const pick = picks[candidate.key];
    if (!pick?.id) continue;
    const group = pickGroup(candidate, pick);
    const existing = grouped.get(group);
    if (existing) {
      existing.anchors.push(...candidate.anchors);
      continue;
    }

    let sense: SourceCard['sense'];
    if (pick.id === pendingSourcePick || pick.id === 'draft') {
      const meaning = pick.id === pendingSourcePick ? pendingSourceMeaning : pick.meaning?.trim();
      if (!meaning) throw new Error(`Enter a meaning for ${candidate.word}.`);
      const id = 'draft-' + await hashSource(pick.id === pendingSourcePick
        ? { source: sourceId, word: normalized(candidate.word), locale, unresolved: true }
        : { source: sourceId, word: candidate.word.toLocaleLowerCase('pt'), locale, meaning });
      sense = { kind: 'draft', id, word: candidate.word, meaning };
    } else {
      const match = candidate.senses.find(({ entry }) => entry.id === pick.id);
      if (!match) throw new Error(`The selected meaning for ${candidate.word} is unavailable.`);
      sense = { kind: 'canonical', id: match.entry.id, packKey: match.packKey };
    }
    grouped.set(group, { sense, anchors: [...candidate.anchors] });
  }
  // Limit repeated context references so long sources fit the cloud release payload.
  return sourceCardsSchema.parse([...grouped.values()].map(({ sense, anchors }) => {
    anchors.sort((a, b) => a.segment - b.segment || a.start - b.start || b.end - a.end);
    return { sense, anchors: anchors.length <= 24 ? anchors
      : Array.from({ length: 24 }, (_, index) => anchors[Math.round(index * (anchors.length - 1) / 23)]) };
  }));
}

export async function refreshSourceSelection(map: SourceMap, lexicon: LexiconSense[], locale: Locale) {
  if (isCuratedSource(map.document)) return map.cards;
  const updatedKeys = new Map(lexicon.map(({ entry, packKey }) => [entry.id, packKey]));
  const kept = map.cards.flatMap(({ sense, anchors }): SourceCard[] => {
    if (sense.kind === 'draft') return sense.meaning === pendingSourceMeaning ? [] : [{ sense, anchors }];
    return [{ sense: sense.identityLocale ? sense : { ...sense, packKey: updatedKeys.get(sense.id) ?? sense.packKey }, anchors }];
  });
  const anchorKey = ({ segment, start, end }: Anchor) => `${segment}:${start}:${end}`;
  const locked = new Set(kept.flatMap(({ anchors }) => anchors.map(anchorKey)));
  const rows = sourceCandidates(map.document, lexicon, locale).flatMap((candidate) => {
    const anchors = candidate.anchors.filter((anchor) => !locked.has(anchorKey(anchor)));
    return anchors.length ? [{ ...candidate, anchors }] : [];
  });
  const { picks } = automaticSourcePicks(rows, SOURCE_CARD_LIMIT - kept.length);
  if (!Object.keys(picks).length) return kept.length ? kept : map.cards;
  const fresh = await buildSourceSelection(map.document, rows, picks, locale);
  const byId = new Map(kept.map((card) => [card.sense.id, card]));
  for (const card of fresh) {
    const previous = byId.get(card.sense.id);
    if (previous) card.anchors = [...previous.anchors, ...card.anchors]
      .sort((a, b) => a.segment - b.segment || a.start - b.start).slice(0, 3000);
    byId.set(card.sense.id, card);
  }
  return sourceCardsSchema.parse([...byId.values()].sort((a, b) =>
    a.anchors[0].segment - b.anchors[0].segment || a.anchors[0].start - b.anchors[0].start
      || a.sense.id.localeCompare(b.sense.id)));
}

export async function materializeSourcePack(release: SourceRelease, source: SourceDocument, selection: SourceCard[],
  resolveSense: (packKey: string, entryId: string) => Entry | undefined): Promise<Pack> {
  const cards = sourceCardsSchema.parse(selection);
  if (cards.length !== release.entry_count || !release.pack_key.startsWith(release.collection_id + '@')
    || await hashSource(source) !== release.source_id) throw new Error('Source pack verification failed.');
  const seen = new Set<string>();
  const sourceContexts: Record<string, SourceStudyContext> = {};
  const sourceAudioLocales: Record<string, Locale> = {};
  const entries = cards.map(({ sense, anchors }): Entry => {
    if (seen.has(sense.id)) throw new Error('A pack cannot contain the same meaning twice.');
    seen.add(sense.id);
    for (const anchor of anchors) {
      if (anchor.end > (source.segments[anchor.segment]?.text.length ?? 0)) throw new Error('A source reference is invalid.');
    }
    if (sense.kind === 'draft') {
      if (!/^draft-[a-f0-9]{64}$/.test(sense.id)) throw new Error('Invalid draft meaning ID.');
      return { id: sense.id, lemma: sense.word, gloss: sense.meaning, locale: release.locale,
        pos: 'Unreviewed', register: 'Unreviewed', forms: [],
        accepted: sense.meaning === pendingSourceMeaning ? [] : [sense.meaning], media: {}, frequency: anchors.length };
    }
    const entry = resolveSense(sense.packKey, sense.id);
    if (!entry) throw new Error('A shared lexicon entry is unavailable.');
    const { segment, start, end } = anchors[0];
    const line = source.segments[segment].text;
    const offset = Math.max(0, start - 150);
    const prefix = offset > 0 ? '…' : '';
    const suffix = end + 150 < line.length ? '…' : '';
    sourceContexts[sense.id] = { text: prefix + line.slice(offset, end + 150) + suffix,
      start: start - offset + prefix.length, end: end - offset + prefix.length };
    const { first_ms: _first, token_frequency: _tokens, ...shared } = entry;
    if (entry.locale !== release.locale) {
      // Meaning is shared. Keep dialect-specific recordings and production out of this pack’s queue.
      shared.media = { image: entry.media.image, no_image_reason: entry.media.no_image_reason };
      shared.pronunciation = undefined;
      shared.comparison = undefined;
    } else if (entry.media.word_audio) {
      sourceAudioLocales[sense.id] = entry.locale;
    }
    return { ...shared, locale: sense.identityLocale ?? entry.locale, frequency: anchors.length };
  });
  return { key: release.pack_key, id: release.collection_id, version: release.pack_key.split('@')[1], title: release.title,
    kind: 'source', locale: release.locale, edition: sourceLabels[source.type], entries, coverage: [], sourceContexts,
    sourceAudioLocales, cover: release.cover ?? source.cover,
    sourceHash: release.source_id, manifestHash: await hashSource({ release: release.pack_key, title:release.title,
      locale:release.locale, source:release.source_id, cards }),
  };
}
