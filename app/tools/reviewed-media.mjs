import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { entrySchema } from '../src/pack.ts';
import { createHash } from 'node:crypto';
import { collectMedia, makeFile, readJson } from './pack-io.mjs';

async function mediaRecord(root, job, attempt, extension, validatedAudio) {
  const file = await realpath(resolve(root, attempt.file));
  const name = relative(root, file);
  if (!name || name === '..' || name.startsWith('../') || isAbsolute(name)) {
    throw new Error(`Approved media escapes its production directory for ${job}`);
  }
  const info = await stat(file);
  if (!info.isFile() || info.size > 32 * 1024 * 1024) throw new Error(`Invalid approved media file for ${job}`);
  const path = `media/${job}-${attempt.sha256}.${extension}`;
  const record = await makeFile(path, await readFile(file), {
    sha256: attempt.sha256,
    provenance: validatedAudio
      ? 'Daily workbench audio accepted by the project owner after technical validation. Listening review was waived.'
      : 'Daily workbench candidate approved by the local reviewer for these exact bytes.',
    rights: 'Private study only.',
  });
  if (record.file.sha256 !== attempt.sha256) throw new Error(`Approved media checksum changed for ${job}`);
  return record;
}

export async function reviewedMedia(reviewsPath, productionPath, inventory, { acceptValidatedAudio = false } = {}) {
  const root = await realpath(productionPath);
  const [reviews, ledger] = await Promise.all([readJson(reviewsPath), readJson(resolve(root, 'ledger.json'))]);
  if (!Array.isArray(reviews)) throw new Error('Reviewed entries must be an array');
  const shared = await readJson(new URL('../../media/shared-visuals.json', import.meta.url));
  const entries = [];
  const files = [];
  const withheld = [];
  const seen = new Set();
  for (const receipt of reviews) {
    const { verdict, reviewer, note } = receipt;
    if (verdict !== 'approved' || typeof reviewer !== 'string' || !reviewer.trim()
        || typeof note !== 'string' || !note.trim()) throw new Error('A linguistic approval with evidence is required');
    const entry = entrySchema.parse(receipt.entry);
    const { id, locale, lemma, example, pronunciation, comparison, media } = entry;
    const stats = inventory.get(id);
    if (!stats || seen.has(id) || locale !== stats.locale || !example || !pronunciation || collectMedia(entry).length
        || (comparison && !comparison.pronunciation)) throw new Error(`Invalid reviewed entry for ${id}`);
    seen.add(id);

    const slots = [
      [`${id}-br-word`, 'mp3', lemma, 'pt-BR', 'word_audio', 'media'],
      [`${id}-br-example`, 'mp3', example.sentence, 'pt-BR', 'example_audio', 'media'],
    ];
    const sharedImage = shared.entries[id];
    if (!media?.no_image_reason && !sharedImage) slots.push([`${id}-image`, 'webp', null, null, 'image', 'media']);
    if (comparison) slots.push(
      [`${id}-pt-word`, 'mp3', comparison.lemma, 'pt-PT', 'word_audio', 'comparison'],
      [`${id}-pt-example`, 'mp3', comparison.example.sentence, 'pt-PT', 'example_audio', 'comparison'],
    );
    const attempts = slots.map(([key]) => ledger.attempts[key]?.at(-1));
    const validatedAudio = attempts.map((attempt, index) => acceptValidatedAudio && slots[index][1] === 'mp3'
      && attempt?.status === 'needs_review' && attempt.provenance?.technical_review === 'passed'
      && attempt.provenance?.output_sha256 === attempt.sha256);
    if (attempts.some((attempt, index) => !validatedAudio[index]
        && (attempt?.status !== 'approved' || !attempt.review?.reviewer))) {
      withheld.push(id);
      continue;
    }

    const verified = { ...entry, media: { ...media } };
    if (comparison) verified.comparison = { ...comparison };
    if (sharedImage) {
      const bytes = await readFile(new URL('../../' + sharedImage.path, import.meta.url));
      if (createHash('sha256').update(bytes).digest('hex') !== sharedImage.sha256) throw new Error('Shared visual digest mismatch');
      const record = await makeFile(`media/${id}-shared-${sharedImage.sha256}.webp`, bytes,
        { sha256: sharedImage.sha256, provenance: 'Shared library original illustration, reviewed by the authoring agent.', rights: 'Public original illustration approved for LusoLex.' });
      verified.media.image = record.file.path;
      files.push(record);
    }
    for (const [index, [key, extension, text, dialect, role, owner]] of slots.entries()) {
      const attempt = attempts[index];
      if (text !== null && (attempt.provenance.text !== text || attempt.provenance.locale !== dialect
          || attempt.provenance.role !== role)) throw new Error(`Approved recording does not match the reviewed text for ${key}`);
      const record = await mediaRecord(root, key, attempt, extension, validatedAudio[index]);
      verified[owner][role] = record.file.path;
      files.push(record);
    }
    entries.push({ ...verified, frequency: stats.frequency, token_frequency: stats.token_frequency, first_ms: stats.first_ms });
  }
  return { entries, files, withheld };
}
