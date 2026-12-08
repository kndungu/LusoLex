import { link, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { digest, verifyBundle } from '../src/pack.ts';

const args = process.argv.slice(2);
if (args.length !== 2) {
  console.error('Usage: node tools/draft-pack.mjs draft-spec.json output.json');
  process.exitCode = 1;
} else {
  const [specPath, outputPath] = args;
  const { manifest, entries } = JSON.parse(await readFile(specPath, 'utf8'));
  if (manifest.status !== 'draft') throw new Error('Only text-only draft specifications use this command');
  const files = [];
  const payload = [];
  for (const [path, data] of [['entries.json', entries], ['coverage.json', []]]) {
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    files.push({ path, sha256: await digest(bytes.buffer), bytes: bytes.byteLength });
    payload.push({ path, base64: Buffer.from(bytes).toString('base64') });
  }
  const bundle = { manifest: { ...manifest, files }, payload };
  const { pack } = await verifyBundle(bundle);
  const target = resolve(outputPath);
  const folder = await mkdtemp(join(dirname(target), '.draft-pack-'));
  try {
    const staged = join(folder, 'draft.json');
    await writeFile(staged, JSON.stringify(bundle), { flag: 'wx' });
    await link(staged, target);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  console.log(`Verified and wrote ${pack.entries.length} entries in ${pack.key}`);
}
