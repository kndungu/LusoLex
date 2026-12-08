import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { entrySchema, MAX_BUNDLE_BYTES, verifyBundle } from '../src/pack.ts';
import { canonical, collectMedia, makeFile, readJson, writeRelease } from './pack-io.mjs';

const help = `Usage:
  node tools/content.mjs split PACK --output DIRECTORY [--apply]
  node tools/content.mjs compile COLLECTION --source DIRECTORY [--target private|public]
    [--clearances FILE] [--output PACK --apply]

Split a verified media pack into private authoring data. Compile a collection
using the lexicon and media library in its source directory. Private is the
default target. A public build requires explicit release clearances.
`;
const version = z.literal('1.0.0');
const sha = z.string().regex(/^[0-9a-f]{64}$/);
const distribution = z.enum(['private', 'public']);
const lexicalEntry = entrySchema.omit({
  frequency: true, token_frequency: true, first_ms: true, distractors: true, media: true,
}).extend({
  comparison: entrySchema.shape.comparison.unwrap().omit({ word_audio: true, example_audio: true }).optional(),
});
const membership = entrySchema.pick({ id: true, frequency: true, token_frequency: true, first_ms: true, distractors: true });
const mediaBinding = entrySchema.pick({ id: true, media: true }).extend({
  comparison: entrySchema.shape.comparison.unwrap().pick({ word_audio: true, example_audio: true }).optional(),
});
const asset = z.strictObject({
  path: z.string().startsWith('media/'), sha256: sha, bytes: z.number().int().positive().max(32 * 1024 * 1024),
  distribution: distribution.optional(),
  review: z.strictObject({ sha256: sha, provenance: z.string().min(1), rights: z.string().min(1) }),
});
const lexiconSchema = z.strictObject({
  schema_version: version, lexicon_id: z.literal('lusolex-pt'),
  version: z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/), entries: z.array(lexicalEntry),
});
const mediaSchema = z.strictObject({
  schema_version: version, distribution: z.literal('private'), bindings: z.array(mediaBinding), assets: z.array(asset),
});
const collectionSchema = z.strictObject({
  schema_version: version, distribution, lexicon_sha256: sha, media_sha256: sha,
  release: z.record(z.string(), z.unknown()), members: z.array(membership), coverage: z.array(z.unknown()),
});
const clearanceSchema = z.strictObject({
  schema_version: version,
  approvals: z.array(z.strictObject({
    scope: z.enum(['collection', 'lexicon', 'media']),
    sha256: sha,
    license: z.string().trim().min(1),
    evidence: z.string().trim().min(1),
  })),
});

const jsonBytes = (value) => Buffer.from(JSON.stringify(canonical(value)), 'utf8');
const checksum = (bytes) => createHash('sha256').update(bytes).digest('hex');
const unique = (rows, key, label) => {
  const index = new Map(rows.map((row) => [row[key], row]));
  if (index.size !== rows.length) throw new Error(`Duplicate ${label}`);
  return index;
};

async function split(input, output, apply) {
  const bundle = await readJson(input);
  const { pack } = await verifyBundle(bundle);
  if (pack.kind === 'draft') throw new Error('Split requires a verified media pack');
  const payload = new Map(bundle.payload.map(({ path, base64 }) => [path, base64]));
  const readPayload = (path) => JSON.parse(Buffer.from(payload.get(path), 'base64').toString('utf8'));
  const { files, entry_count: count, ...release } = bundle.manifest;
  const lexicon = { schema_version: '1.0.0', lexicon_id: 'lusolex-pt', version: '0.1.0', entries: [] };
  const media = { schema_version: '1.0.0', distribution: 'private', bindings: [], assets: files.filter((file) => file.review) };
  const members = [];
  for (const raw of readPayload('entries.json')) {
    const { id, frequency, token_frequency, first_ms, distractors, media: entryMedia, comparison, ...entry } = raw;
    members.push({ id, frequency, token_frequency, first_ms, distractors });
    const lexical = { id, ...entry };
    const binding = { id, media: entryMedia };
    if (comparison) {
      const { word_audio, example_audio, ...dialect } = comparison;
      lexical.comparison = dialect;
      binding.comparison = { word_audio, example_audio };
    }
    lexicon.entries.push(lexical);
    media.bindings.push(binding);
  }
  const lexiconBytes = jsonBytes(lexicon);
  const mediaBytes = jsonBytes(media);
  const collection = {
    schema_version: '1.0.0', distribution: 'private', release, members, coverage: readPayload('coverage.json'),
    lexicon_sha256: checksum(lexiconBytes), media_sha256: checksum(mediaBytes),
  };
  // Validate the serialized data so absent optional fields remain absent on round trip.
  lexiconSchema.parse(JSON.parse(lexiconBytes));
  mediaSchema.parse(JSON.parse(mediaBytes));
  collectionSchema.parse(JSON.parse(jsonBytes(collection)));
  if (apply) {
    await mkdir(output);
    try {
      await mkdir(join(output, 'blobs'));
      const blobs = new Map(media.assets.map(({ path, sha256 }) => [sha256, path]));
      for (const [sha256, path] of blobs) {
        await writeFile(join(output, 'blobs', sha256), Buffer.from(payload.get(path), 'base64'));
      }
      await writeFile(join(output, 'lexicon.json'), lexiconBytes);
      await writeFile(join(output, 'media.json'), mediaBytes);
      await writeFile(join(output, 'collection.json'), jsonBytes(collection));
    } catch (error) {
      await rm(output, { recursive: true, force: true });
      throw error;
    }
  }
  return { pack: pack.key, entries: count, media: media.assets.length, written: apply };
}

async function readPinned(path, expected, schema) {
  if ((await stat(path)).size > MAX_BUNDLE_BYTES) throw new Error('Input exceeds the supported size');
  const bytes = await readFile(path);
  if (checksum(bytes) !== expected) throw new Error(`Dependency checksum mismatch for ${path}`);
  const data = JSON.parse(bytes);
  schema.parse(data);
  return data;
}

async function publicClearances(path, collection) {
  const { approvals } = clearanceSchema.parse(await readJson(path));
  const keys = new Set(approvals.map(({ scope, sha256 }) => `${scope}:${sha256}`));
  if (keys.size !== approvals.length) throw new Error('Duplicate distribution clearance');
  const requireClearance = (scope, hash, name) => {
    if (!keys.has(`${scope}:${hash}`)) throw new Error(`Missing public distribution clearance for ${name} (SHA-256 ${hash})`);
  };
  requireClearance('collection', checksum(jsonBytes(collection)), 'the collection');
  requireClearance('lexicon', collection.lexicon_sha256, 'the pinned lexicon');
  return requireClearance;
}

async function compile(input, source, { output, apply, target, clearances }) {
  const collection = collectionSchema.parse(await readJson(input));
  if (collection.distribution !== target) {
    throw new Error(`The collection is marked ${collection.distribution}; release target is ${target}`);
  }
  const requireClearance = target === 'public' ? await publicClearances(clearances, collection) : undefined;
  const [lexicon, media] = await Promise.all([
    readPinned(join(source, 'lexicon.json'), collection.lexicon_sha256, lexiconSchema),
    readPinned(join(source, 'media.json'), collection.media_sha256, mediaSchema),
  ]);
  const lexical = unique(lexicon.entries, 'id', 'lexicon ID');
  const bindings = unique(media.bindings, 'id', 'media binding');
  const inventory = unique(media.assets, 'path', 'asset path');
  const members = unique(collection.members, 'id', 'collection member');
  const entries = [...members.values()].map((member) => {
    const entry = lexical.get(member.id);
    const binding = bindings.get(member.id);
    if (!entry || !binding) throw new Error(`Unresolved lexicon or media binding for ${member.id}`);
    if (member.distractors?.some((id) => !members.has(id))) throw new Error(`Unresolved distractor for ${member.id}`);
    if (Boolean(entry.comparison) !== Boolean(binding.comparison)) {
      throw new Error(`Comparison media mismatch for ${member.id}`);
    }
    return {
      ...entry, ...member, media: binding.media,
      ...(entry.comparison ? { comparison: { ...entry.comparison, ...binding.comparison } } : {}),
    };
  });
  const files = [
    await makeFile('entries.json', jsonBytes(entries)),
    await makeFile('coverage.json', jsonBytes(collection.coverage)),
  ];
  let total = files.reduce((bytes, { file }) => bytes + file.bytes, 0);
  for (const path of [...new Set(entries.flatMap(collectMedia))].sort()) {
    const approved = inventory.get(path);
    if (!approved) throw new Error(`Unresolved media ${path}`);
    if (requireClearance) {
      if (approved.distribution !== 'public') throw new Error(`Media is private or unclassified: ${path}`);
      requireClearance('media', approved.sha256, path);
    }
    const blob = join(source, 'blobs', approved.sha256);
    total += approved.bytes;
    if (total > MAX_BUNDLE_BYTES || (await stat(blob)).size !== approved.bytes) {
      throw new Error(`Invalid media size for ${path}`);
    }
    const record = await makeFile(path, await readFile(blob), approved.review);
    if (record.file.sha256 !== approved.sha256) throw new Error(`Media checksum mismatch for ${path}`);
    files.push(record);
  }
  const bundle = canonical({
    manifest: { ...collection.release, entry_count: entries.length, files: files.map(({ file }) => file) },
    payload: files.map(({ data }) => data),
  });
  const { pack, assets } = await verifyBundle(bundle);
  if (apply) {
    const bytes = jsonBytes(bundle);
    if (bytes.length > MAX_BUNDLE_BYTES) throw new Error('Encoded release exceeds the supported size');
    await writeRelease(output, bytes);
  }
  return { pack: pack.key, manifest_sha256: pack.manifestHash, entries: pack.entries.length, assets: assets.length, target, written: apply };
}

async function main() {
  const [verb, ...args] = process.argv.slice(2);
  if (!verb || verb === '--help' || args.includes('--help')) return console.log(help);
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: {
      source: { type: 'string' }, output: { type: 'string' }, apply: { type: 'boolean', default: false },
      target: { type: 'string' }, clearances: { type: 'string' },
    },
  });
  const [input] = positionals;
  if (positionals.length !== 1 || (values.apply && !values.output)) throw new Error(help);
  const target = distribution.parse(values.target ?? 'private');
  const result = verb === 'split' && !values.source && !values.target && !values.clearances
    ? await split(input, values.output, values.apply)
    : verb === 'compile' && values.source
      && (target === 'public') === Boolean(values.clearances)
      ? await compile(input, resolve(values.source), { ...values, target })
      : undefined;
  if (!result) throw new Error(help);
  console.log(JSON.stringify({ operation: verb, ...result }, null, 2));
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
