import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const edition = z.string().trim().min(1).max(200);
const term = z.string().trim().min(1).max(150);
const prose = z.string().trim().min(1).max(500);
export const localeSchema = z.enum(['pt-BR', 'pt-PT']);
export const packCoverSchema = z.enum(['vitoria-sc', 'sporting-chant', 'sporting-march']);
export type PackCover = z.infer<typeof packCoverSchema>;
const path = z.string().max(180).regex(/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/)
  .refine((value) => value.split('/').every((part) => part !== '.' && part !== '..'));
const example = z.object({
  sentence: prose,
  translation: prose,
  answer: term,
}).strict().refine(({ sentence, answer }) => {
  const pattern = answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{M}])${pattern}(?![\\p{L}\\p{M}])`, 'iu').test(sentence);
}, 'Example must contain the complete answer');
const pronunciation = z.object({
  ipa: term,
  convention: z.enum(['phonemic', 'phonetic']),
  evidence: prose,
  status: z.literal('verified'),
}).strict();

export const teachingProfileSchema = z.object({ explanation: prose.optional(), syllables: term.optional(), stress: term.optional(),
    contextualMeaning: z.boolean().optional(), contextualProduction: z.boolean().optional(),
    contextualAnswers: z.array(z.object({ form: term, cue: prose.optional(), answers: z.array(term).min(1).max(25) }).strict()).max(25).optional(),
    definition: prose.optional(), situation: prose.optional(), distractors: z.array(term).max(12).optional(), pictureEligible: z.boolean().optional(),
    grammar: prose.optional(), level: z.enum(['A1','A2','B1','B2','C1','C2']).optional(),
    conjugations: z.array(z.object({ tense: term, forms: z.array(term).max(12) }).strict()).max(12).optional(),
    related: z.array(z.object({ id, relationship: z.enum(['confusable','related','antonym','expression','form']) }).strict()).max(30).optional(),
    productionClues: z.array(z.object({
      target: term, direction: prose, association: prose, example: prose,
      alternative: term.optional(), retry: prose.optional(),
    }).strict()).max(12).optional(),
    semanticClue: prose.optional(), pronunciationClue: prose.optional(), memoryAid: prose.optional(), hints: z.array(prose).max(10).optional(),
    confusions: z.array(z.object({ lemma: term, meaning: prose, distinction: prose }).strict()).max(12).optional(),
    combinations: z.array(term).max(20).optional(), examples: z.array(example).max(20).optional(),
  }).strict();

export const entrySchema = z.object({
  id,
  lemma: term,
  gloss: term,
  pos: term,
  locale: localeSchema,
  register: term,
  usage_note: prose.optional(),
  teaching: teachingProfileSchema.optional(),
  forms: z.array(term).max(500),
  accepted: z.array(term).max(50),
  gloss_variants: z.array(term).max(25).optional(),
  distractors: z.array(id).max(3).optional(),
  example: example.optional(),
  comparison: z.object({
    lemma: term,
    accepted: z.array(term).max(50),
    example,
    note: prose.optional(),
    pronunciation: pronunciation.optional(),
    word_audio: path.optional(),
    example_audio: path.optional(),
    production: z.boolean().default(true),
  }).strict().optional(),
  frequency: z.number().int().nonnegative().optional(),
  token_frequency: z.number().int().nonnegative().optional(),
  first_ms: z.number().int().nonnegative().optional(),
  pronunciation: pronunciation.optional(),
  media: z.object({
    image: path.optional(),
    no_image_reason: prose.optional(),
    word_audio: path.optional(),
    example_audio: path.optional(),
  }).strict().default({}),
}).strict();

const fileSchema = z.object({
  path,
  sha256,
  bytes: z.number().int().positive().max(32 * 1024 * 1024),
  review: z.object({ sha256, provenance: prose, rights: prose }).strict().optional(),
}).strict();

const manifestSchema = z.object({
  pack_id: id,
  title: edition,
  version: z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/).max(26),
  schema_version: z.literal('1.0.0'),
  app_compatibility: z.literal('lusolex-pwa/1'),
  status: z.enum(['draft', 'pilot', 'preview', 'complete']),
  source_sha256: sha256.optional(),
  collection_type: z.literal('course').optional(),
  edition,
  locale: localeSchema,
  rights: prose,
  created_at: z.iso.datetime(),
  entry_count: z.number().int().positive().max(50_000),
  eligible_token_count: z.number().int().nonnegative(),
  files: z.array(fileSchema).min(2).max(200_000),
}).strict();

const coverageSchema = z.array(z.object({
  segment_ms: z.number().int().nonnegative().multipleOf(300_000),
  count: z.number().int().positive(),
  entry_ids: z.array(id).max(40),
}).strict()).max(100_000);

const bundleSchema = z.object({
  manifest: manifestSchema,
  payload: z.array(z.object({ path, base64: z.string().min(4) }).strict()),
}).strict();

export type Locale = z.infer<typeof localeSchema>;
export type Entry = z.infer<typeof entrySchema>;
export type Coverage = z.infer<typeof coverageSchema>;
export type SourceStudyContext = { text: string; start: number; end: number };
export type Pack = {
  key: string;
  id: string;
  title: string;
  version: string;
  kind: 'practice' | 'course' | 'draft' | 'pilot' | 'preview' | 'complete' | 'source';
  locale: Locale;
  edition: string;
  sourceHash?: string;
  manifestHash?: string;
  entries: Entry[];
  coverage: Coverage;
  sourceContexts?: Record<string, SourceStudyContext>;
  sourceAudioLocales?: Record<string, Locale>;
  cover?: PackCover;
};
export type Asset = { id: string; mime: string; bytes: ArrayBuffer };

export const MAX_BUNDLE_BYTES = 192 * 1024 * 1024;

export async function verifyPackFile(file: Blob) {
  if (file.size > MAX_BUNDLE_BYTES) throw new Error('Pack exceeds the supported size');
  return verifyBundle(JSON.parse(await file.text()));
}

export async function digest(bytes: ArrayBuffer) {
  const checksum = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(checksum), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function decode(base64: string, limit: number): ArrayBuffer {
  if (base64.length !== 4 * Math.ceil(limit / 3)) {
    throw new Error('File size differs from the manifest');
  }
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  if (bytes.length !== limit) throw new Error('File size differs from the manifest');
  return bytes.buffer;
}

function mediaType(file: string, bytes: ArrayBuffer): string {
  const prefix = new Uint8Array(bytes, 0, Math.min(20, bytes.byteLength));
  const tag = (start: number, end: number) => String.fromCharCode(...prefix.slice(start, end));
  if (file.endsWith('.webp') && tag(0, 4) === 'RIFF' && tag(8, 12) === 'WEBP') return 'image/webp';
  if (file.endsWith('.mp3') && (tag(0, 3) === 'ID3' || (prefix[0] === 255 && (prefix[1] & 0xe0) === 0xe0))) return 'audio/mpeg';
  if (file.endsWith('.opus') && tag(0, 4) === 'OggS') return 'audio/ogg';
  throw new Error(`Invalid or unsupported media file ${file}`);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export async function verifyBundle(input: unknown): Promise<{ pack: Pack; assets: Asset[] }> {
  const { manifest, payload } = bundleSchema.parse(input);
  if (manifest.pack_id === 'practice') throw new Error('The practice collection ID is reserved');
  if (manifest.pack_id === 'cidade-de-deus-2002' && manifest.locale !== 'pt-BR') {
    throw new Error('Cidade de Deus requires a Brazilian Portuguese source');
  }
  const files = new Map(payload.map((file) => [file.path, file.base64]));
  const descriptors = new Map(manifest.files.map((file) => [file.path, file]));
  if (files.size !== payload.length || descriptors.size !== manifest.files.length
      || files.size !== descriptors.size) throw new Error('Duplicate or mismatched pack files');

  const assets = new Map<string, Asset>();
  const mediaPaths = new Map<string, string>();
  let rawEntries: unknown;
  let rawCoverage: unknown;
  let total = 0;
  for (const file of manifest.files) {
    total += file.bytes;
    if (total > MAX_BUNDLE_BYTES) throw new Error('Pack exceeds the supported size');
    const base64 = files.get(file.path);
    if (!base64) throw new Error(`Missing pack file ${file.path}`);
    const bytes = decode(base64, file.bytes);
    const hash = await digest(bytes);
    if (hash !== file.sha256) throw new Error(`Checksum mismatch for ${file.path}`);
    if (file.path === 'entries.json' || file.path === 'coverage.json') {
      const decoded: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (file.path === 'entries.json') rawEntries = decoded;
      else rawCoverage = decoded;
      continue;
    }
    if (!file.path.startsWith('media/') || file.review?.sha256 !== hash) {
      throw new Error(`Missing media review for ${file.path}`);
    }
    const mime = mediaType(file.path, bytes);
    mediaPaths.set(file.path, hash);
    assets.set(hash, { id: hash, mime, bytes });
  }

  const entries = z.array(entrySchema).max(50_000).parse(rawEntries);
  const coverage = coverageSchema.parse(rawCoverage);
  const ids = new Set(entries.map((entry) => entry.id));
  if (ids.size !== entries.length || entries.length !== manifest.entry_count) {
    throw new Error('Duplicate or mismatched entry IDs');
  }

  const draft = manifest.status === 'draft';
  const preview = manifest.status === 'preview';
  const fullInventory = preview || manifest.status === 'complete';
  const course = manifest.collection_type === 'course';
  if (course && (manifest.status !== 'complete' || manifest.source_sha256 || coverage.length || manifest.eligible_token_count)) {
    throw new Error('A course cannot contain film source or coverage data');
  }
  if (!course && !manifest.source_sha256) throw new Error('Missing film source checksum');
  if (draft && (coverage.length || manifest.eligible_token_count || assets.size)) {
    throw new Error('Draft packs support text only and omit film-wide coverage');
  }
  if (!draft && !course && !manifest.eligible_token_count) throw new Error('Missing film coverage denominator');
  const used = new Set<string>();
  function media(file: string | undefined, image: boolean) {
    const hash = file && mediaPaths.get(file);
    if (!file || !hash || Boolean(assets.get(hash)?.mime.startsWith('image/')) !== image) {
      throw new Error(`Missing or incorrect ${image ? 'image' : 'audio'} ${file ?? 'reference'}`);
    }
    used.add(file);
    return hash;
  }
  for (const entry of entries) {
    if (!preview && !entry.example) throw new Error(`Missing study example for ${entry.id}`);
    if (draft) {
      if (entry.locale !== manifest.locale || !entry.frequency || typeof entry.first_ms !== 'number'
          || entry.token_frequency !== undefined
          || Object.keys(entry.media).length || entry.pronunciation || entry.comparison) {
        throw new Error(`Invalid text-only draft entry ${entry.id}`);
      }
      continue;
    }
    if (entry.locale !== manifest.locale || (!preview && !entry.pronunciation)) {
      throw new Error(`Missing verified pronunciation or wrong locale for ${entry.id}`);
    }
    if (course && (entry.frequency !== undefined || entry.first_ms !== undefined || entry.token_frequency !== undefined)) {
      throw new Error(`Unexpected film occurrence data for course entry ${entry.id}`);
    }
    if (!course && (!entry.frequency || typeof entry.first_ms !== 'number')) {
      throw new Error(`Missing occurrence data for ${entry.id}`);
    }
    if (entry.token_frequency !== undefined && entry.pos !== 'expression') {
      throw new Error(`Token frequency override requires an expression for ${entry.id}`);
    }
    if (!preview || entry.media.word_audio) entry.media.word_audio = media(entry.media.word_audio, false);
    if (entry.media.example_audio && !entry.example) throw new Error(`Missing example for audio on ${entry.id}`);
    if (!preview || entry.media.example_audio) entry.media.example_audio = media(entry.media.example_audio, false);
    if (entry.media.image) entry.media.image = media(entry.media.image, true);
    else if (!preview && !entry.media.no_image_reason) throw new Error(`Missing image review or exemption for ${entry.id}`);
    if (entry.comparison) {
      if (entry.locale !== 'pt-BR' || (!preview && !entry.comparison.pronunciation)) {
        throw new Error(`Missing verified comparison pronunciation for ${entry.id}`);
      }
      if (!preview || entry.comparison.word_audio) entry.comparison.word_audio = media(entry.comparison.word_audio, false);
      if (!preview || entry.comparison.example_audio) entry.comparison.example_audio = media(entry.comparison.example_audio, false);
    }
  }
  if (used.size !== mediaPaths.size) throw new Error('Pack contains unreferenced media');

  let covered = 0;
  const segments = new Set<string>();
  const mappedCount = new Map<string, number>();
  for (const group of coverage) {
    const members = [...new Set(group.entry_ids)].sort();
    const key = `${group.segment_ms}:${members.join(',')}`;
    if (members.length !== group.entry_ids.length || members.some((member) => !ids.has(member))
        || segments.has(key) || (fullInventory && !members.length)) {
      throw new Error('Invalid token coverage references');
    }
    segments.add(key);
    covered += group.count;
    for (const id of members) mappedCount.set(id, (mappedCount.get(id) ?? 0) + group.count);
  }
  if (covered !== manifest.eligible_token_count) throw new Error('Coverage denominator does not reconcile');
  for (const entry of entries) {
    const mapped = mappedCount.get(entry.id) ?? 0;
    const tokenFrequency = entry.token_frequency ?? entry.frequency;
    if (!draft && !course && (tokenFrequency === undefined || mapped > tokenFrequency
        || (fullInventory && mapped !== tokenFrequency))) {
      throw new Error(`Frequency does not reconcile for ${entry.id}`);
    }
  }

  return {
    pack: {
      key: `${manifest.pack_id}@${manifest.version}`,
      id: manifest.pack_id,
      title: manifest.title,
      version: manifest.version,
      kind: course ? 'course' : manifest.status,
      locale: manifest.locale,
      edition: manifest.edition,
      sourceHash: manifest.source_sha256,
      manifestHash: await digest(new TextEncoder().encode(stableJson(manifest)).buffer),
      entries,
      coverage,
    },
    assets: [...assets.values()],
  };
}
