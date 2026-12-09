import { z } from 'zod';
import { db, installPack, type StudyDatabase } from './db';
import { verifyPackFile } from './pack';

const collectionId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
const catalogSchema = z.strictObject({
  schema_version: z.literal('1.0.0'),
  default_collection: collectionId.optional(),
  packs: z.array(z.strictObject({
    id: collectionId,
    version: z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/).max(26),
    filename: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}\.json$/),
    manifest_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })).max(50),
}).refine(({ default_collection, packs }) => {
  const ids = new Set(packs.map(({ id }) => id));
  return ids.size === packs.length && (!default_collection || ids.has(default_collection));
}, 'Duplicate or unresolved catalog collection');

const requestOptions = () => ({ cache: 'no-store' as const, signal: AbortSignal.timeout(6000) });
const base = import.meta.env.BASE_URL;

export async function syncPackCatalog(database: StudyDatabase = db, request: typeof fetch = fetch) {
  const response = await request(`${base}pack-catalog.json`, requestOptions());
  if (response.status === 404) return;
  if (!response.ok) throw new Error(`The pack catalog could not be loaded (HTTP ${response.status}).`);
  // Vite's SPA fallback returns the app shell when no catalog is configured.
  if (!response.headers.get('Content-Type')?.startsWith('application/json')) return;
  const catalog = catalogSchema.parse(await response.json());
  const failures: string[] = [];
  for (const item of catalog.packs) {
    const key = `${item.id}@${item.version}`;
    try {
      const current = await database.packs.get(key);
      if (current?.manifestHash === item.manifest_sha256) continue;
      if (current) throw new Error('The stored version has a different manifest.');
      const download = await request(`${base}collection-packs/${item.filename}`, requestOptions());
      if (!download.ok) throw new Error(`Download failed (HTTP ${download.status}).`);
      const { pack, assets } = await verifyPackFile(await download.blob());
      if (pack.key !== key || pack.manifestHash !== item.manifest_sha256) {
        throw new Error('The download differs from the catalog manifest.');
      }
      await installPack(pack, assets, database);
    } catch (problem) {
      failures.push(`${key}: ${problem instanceof Error ? problem.message : 'Installation failed.'}`);
    }
  }
  return { defaultCollection: catalog.default_collection, failures };
}
