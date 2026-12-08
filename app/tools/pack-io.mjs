import { link, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { digest, MAX_BUNDLE_BYTES } from '../src/pack.ts';

export const readJson = async (path) => {
  if ((await stat(path)).size > MAX_BUNDLE_BYTES) throw new Error('Input exceeds the supported size');
  return JSON.parse(await readFile(path, 'utf8'));
};

export function canonical(value) {
  if (typeof value === 'string') return value.normalize('NFC');
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite pack data');
  return value;
}

export async function makeFile(path, contents, review) {
  const sha256 = await digest(Uint8Array.from(contents).buffer);
  return {
    file: { path, sha256, bytes: contents.length, ...(review ? { review } : {}) },
    data: { path, base64: Buffer.from(contents).toString('base64') },
  };
}

export function collectMedia(entry) {
  return [
    entry.media?.image, entry.media?.word_audio, entry.media?.example_audio,
    entry.comparison?.word_audio, entry.comparison?.example_audio,
  ].filter(Boolean);
}

export async function writeRelease(path, text) {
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
