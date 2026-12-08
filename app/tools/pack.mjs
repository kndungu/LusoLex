import { readFile, realpath, link, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { digest, MAX_BUNDLE_BYTES, verifyBundle } from '../src/pack.ts';

const help = `Usage:
  pnpm pack:build -- --config /path/to/pack.json [--output release.json --apply]
  pnpm pack:verify -- release.json

Config keys: pack_id, title, version, status (pilot or complete), created_at (ISO UTC),
rights (short release-safe summary), aggregates (author pack-aggregates output),
entries (reviewed lexical records), media_root, reviews (approved media records).
Relative file paths are resolved beside the config.
`;
const readJson = async (path) => {
  if ((await stat(path)).size > MAX_BUNDLE_BYTES) throw new Error('Input exceeds the supported size');
  return JSON.parse(await readFile(path, 'utf8'));
};

function canonical(value) {
  if (typeof value === 'string') return value.normalize('NFC');
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite pack data');
  return value;
}

async function makeFile(path, contents, review) {
  const sha256 = await digest(Uint8Array.from(contents).buffer);
  return {
    file: { path, sha256, bytes: contents.length, ...(review ? { review } : {}) },
    data: { path, base64: Buffer.from(contents).toString('base64') },
  };
}

function collectMedia(entry) {
  return [
    entry.media?.image, entry.media?.word_audio, entry.media?.example_audio,
    entry.comparison?.word_audio, entry.comparison?.example_audio,
  ].filter(Boolean);
}

async function build(configFile) {
  const directory = dirname(resolve(configFile));
  const config = await readJson(configFile);
  const local = (path) => resolve(directory, path);
  const [inventory, input, reviews, mediaRoot] = await Promise.all([
    readJson(local(config.aggregates)), readJson(local(config.entries)),
    readJson(local(config.reviews)), realpath(local(config.media_root)),
  ]);
  if (!Array.isArray(input) || !Array.isArray(reviews)) throw new Error('Entries and reviews must be arrays');
  const release = new Map(inventory.entries.map((entry) => [entry.id, entry]));
  const approved = new Map(reviews.map((review) => [review.path, review]));
  if (approved.size !== reviews.length || release.size !== inventory.entries.length) {
    throw new Error('Duplicate media reviews or aggregate entry IDs');
  }

  const entries = input.map((entry) => {
    const stats = release.get(entry.id);
    if (!stats) throw new Error(`No source-derived occurrence data for ${entry.id}`);
    return { ...entry, ...stats };
  }).sort((a, b) => a.id.localeCompare(b.id));
  if (entries.length !== release.size) throw new Error('Entries differ from the selected source-derived inventory');
  const coverage = inventory.coverage;
  const lines = (data) => Buffer.from(JSON.stringify(canonical(data)), 'utf8');
  const records = [await makeFile('entries.json', lines(entries)), await makeFile('coverage.json', lines(coverage))];

  const paths = [...new Set(entries.flatMap(collectMedia))].sort();
  for (const path of paths) {
    if (!/^media\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(path)
      || path.split('/').some((part) => part === '..' || part === '.')) throw new Error('Unsafe media path');
    const review = approved.get(path);
    if (!review || review.verdict !== 'approved') throw new Error(`No approved review for ${path}`);
    const hostFile = await realpath(join(mediaRoot, path));
    const remaining = relative(mediaRoot, hostFile);
    if (!remaining || isAbsolute(remaining) || remaining === '..' || remaining.startsWith('../')) {
      throw new Error('Media path escapes the pack directory');
    }
    const stats = await stat(hostFile);
    if (!stats.isFile() || stats.size > 32 * 1024 * 1024) throw new Error('Media file exceeds supported limits');
    records.push(await makeFile(path, await readFile(hostFile),
      { sha256: review.sha256, provenance: review.provenance, rights: review.rights }));
  }

  return canonical({
    manifest: {
      pack_id: config.pack_id, title: config.title, version: config.version,
      created_at: config.created_at, status: config.status, rights: config.rights,
      app_compatibility: 'lusolex-pwa/1', schema_version: '1.0.0', entry_count: entries.length,
      source_sha256: inventory.source_sha256, edition: inventory.edition, locale: inventory.locale,
      eligible_token_count: inventory.eligible_token_count, files: records.map(({ file }) => file),
    },
    payload: records.map(({ data }) => data),
  });
}

async function writeRelease(path, text) {
  const output = resolve(path);
  const directory = await mkdtemp(join(dirname(output), '.release-'));
  const temporary = join(directory, 'release');
  try {
    await writeFile(temporary, text, { flag: 'wx' });
    await link(temporary, output);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function main() {
  const [verb, ...args] = process.argv.slice(2);
  if (!verb || args.includes('--help') || verb === '--help') {
    console.log(help);
    return;
  }
  const { values, positionals } = parseArgs({
    args: args[0] === '--' ? args.slice(1) : args,
    options: { config: { type: 'string' }, output: { type: 'string' }, apply: { type: 'boolean' } },
    allowPositionals: true,
  });
  const bundle = verb === 'build' && values.config
    ? await build(values.config)
    : verb === 'verify' && positionals.length === 1 ? await readJson(positionals[0]) : undefined;
  if (!bundle) throw new Error(help);
  const { pack, assets } = await verifyBundle(bundle);
  if (values.apply) {
    if (verb !== 'build' || !values.output) throw new Error('Use build with --output to apply');
    const text = JSON.stringify(bundle);
    if (Buffer.byteLength(text) > MAX_BUNDLE_BYTES) throw new Error('Encoded release exceeds the supported size');
    await writeRelease(values.output, text);
  }
  console.log(JSON.stringify({ operation: verb, written: values.apply === true, pack: pack.key,
    manifest_sha256: pack.manifestHash, entries: pack.entries.length, assets: assets.length }, null, 2));
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
