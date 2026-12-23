// Publish reusable reviewed lexical material only when exact recording bytes have public clearances.
// Usage: node tools/publish-complete-cards.mjs VERIFIED_BUNDLE [--apply]
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { verifyBundle } from '../src/pack.ts';
import { sharedCompleteCardSchema, sharedCompleteCatalogSchema } from '../src/shared-cards.ts';
const [bundle, flag] = process.argv.slice(2);
if (!bundle || (flag && flag !== '--apply')) throw new Error('Provide verified bundle and optional --apply.');
const root = new URL('../../', import.meta.url);
const target = new URL('media/shared-complete-cards.json', root);
const catalog = sharedCompleteCatalogSchema.parse(JSON.parse(await readFile(target, 'utf8')));
const { pack } = await verifyBundle(JSON.parse(await readFile(resolve(bundle), 'utf8')));
const approved = new Map();
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
for (const day of await readdir(new URL('media/daily/',root))) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
  for (const name of (await readdir(new URL(`media/daily/${day}/`,root))).filter(name => /^manifest(?:-film)?\.json$/.test(name))) {
  const manifest = JSON.parse(await readFile(new URL(`media/daily/${day}/${name}`,root),'utf8'));
  if (manifest.scope !== 'public') continue;
  for (const job of manifest.jobs) {
    if (!job.asset || job.status === 'rejected' || job.clearance?.sha256 !== job.sha256) continue;
    if (!/^[a-z0-9-]+\/(audio\.mp3|runtime\.webp)$/.test(job.asset)) continue;
    const path = `media/daily/${day}/${job.asset}`;
    if (hash(await readFile(new URL(path,root))) !== job.sha256) throw new Error('Public asset digest mismatch');
    approved.set(`${job.entry_id}:${job.locale ?? 'image'}:${job.role ?? 'image'}:${job.sha256}`,{sha256:job.sha256,path});
  }
  }
}
const visuals = JSON.parse(await readFile(new URL('media/shared-visuals.json',root),'utf8')).entries;
let added = 0;
for (const entry of pack.entries) {
  if (!entry.example || !entry.pronunciation || !entry.media.word_audio || !entry.media.example_audio) continue;
  const word = approved.get(`${entry.id}:${entry.locale}:word_audio:${entry.media.word_audio}`);
  const example = approved.get(`${entry.id}:${entry.locale}:example_audio:${entry.media.example_audio}`);
  const visual = visuals[entry.id];
  const image = approved.get(`${entry.id}:image:image:${entry.media.image}`) ?? (visual && visual.sha256 === entry.media.image ? {sha256:visual.sha256,path:visual.path} : undefined);
  if (!word || !example || (!image && !entry.media.no_image_reason)) continue;
  const value = {entry: {id:entry.id,lemma:entry.lemma,gloss:entry.gloss,pos:entry.pos,locale:entry.locale,accepted:entry.accepted,example:entry.example,pronunciation:entry.pronunciation}, word, example, image, contextReason:entry.media.no_image_reason};
  const key = `${entry.id}:${entry.locale}`;
  const canonical = sharedCompleteCardSchema.parse(value);
  if (JSON.stringify(catalog.entries[key]) !== JSON.stringify(canonical)) {catalog.entries[key] = canonical;added++;}
}
const validated = sharedCompleteCatalogSchema.parse(catalog);
if (flag === '--apply') await writeFile(target,JSON.stringify(validated,null,2)+'\n');
console.log(JSON.stringify({added,total:Object.keys(catalog.entries).length,applied:flag === '--apply'}));
