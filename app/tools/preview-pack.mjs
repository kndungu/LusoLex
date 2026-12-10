import { parseArgs } from 'node:util';
import { MAX_BUNDLE_BYTES, verifyBundle } from '../src/pack.ts';
import { canonical, makeFile, readJson, writeRelease } from './pack-io.mjs';

const help = `Usage:
  node tools/preview-pack.mjs --inventory INVENTORY --media-pack PACK
    --version VERSION --created-at UTC_TIMESTAMP [--output OUTPUT --apply]
`;

async function main() {
  const { values } = parseArgs({
    options: {
      inventory: { type: 'string' }, 'media-pack': { type: 'string' }, version: { type: 'string' },
      'created-at': { type: 'string' }, output: { type: 'string' }, apply: { type: 'boolean' }, help: { type: 'boolean' },
    },
  });
  if (values.help) return console.log(help);
  if (!values.inventory || !values['media-pack'] || !values.version || !values['created-at'] || (values.apply && !values.output)) {
    throw new Error(help);
  }
  const [inventory, source] = await Promise.all([readJson(values.inventory), readJson(values['media-pack'])]);
  const { pack } = await verifyBundle(source);
  if (!['pilot', 'preview'].includes(pack.kind) || inventory.source_sha256 !== pack.sourceHash || inventory.locale !== pack.locale) {
    throw new Error('The approved media pack must belong to this film source and locale');
  }
  const lexical = new Map(inventory.entries.map((entry) => [entry.id, entry]));
  if (lexical.size !== inventory.entries.length) throw new Error('Duplicate preview sense ID');
  const encoded = source.payload.find(({ path }) => path === 'entries.json');
  for (const entry of JSON.parse(Buffer.from(encoded.base64, 'base64').toString('utf8'))) {
    const current = lexical.get(entry.id);
    if (!current) throw new Error(`The preview inventory is missing an existing sense: ${entry.id}`);
    const { frequency, token_frequency, first_ms } = current;
    lexical.set(entry.id, { ...entry, frequency, token_frequency, first_ms });
  }
  const encode = (data) => Buffer.from(JSON.stringify(canonical(data)), 'utf8');
  const records = [
    await makeFile('entries.json', encode([...lexical.values()])),
    await makeFile('coverage.json', encode(inventory.coverage)),
  ];
  const mediaOnly = ({ path }) => path.startsWith('media/');
  const assembled = canonical({
    manifest: {
      ...source.manifest, title: 'Cidade de Deus (full-film preview)', version: values.version,
      status: 'preview', rights: 'Private study only. Includes source-derived film statistics and approved pilot media.',
      created_at: values['created-at'], edition: inventory.edition, entry_count: lexical.size,
      eligible_token_count: inventory.eligible_token_count,
      files: [...records.map(({ file }) => file), ...source.manifest.files.filter(mediaOnly)],
    },
    payload: [...records.map(({ data }) => data), ...source.payload.filter(mediaOnly)],
  });
  const output = await verifyBundle(assembled);
  if (values.apply) {
    const result = JSON.stringify(assembled);
    if (Buffer.byteLength(result) > MAX_BUNDLE_BYTES) throw new Error('Encoded preview exceeds the supported size');
    await writeRelease(values.output, result);
  }
  console.log(JSON.stringify({ pack: output.pack.key, entries: output.pack.entries.length,
    assets: output.assets.length, manifest_sha256: output.pack.manifestHash, written: Boolean(values.apply) }, null, 2));
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
