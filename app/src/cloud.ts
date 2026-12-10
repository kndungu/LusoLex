import { createClient, type Session as AuthSession } from '@supabase/supabase-js';
import { z } from 'zod';
import { MAX_BUNDLE_BYTES, verifyPackFile } from './pack';
import { installPack, type CloudOperation, type StudyDatabase } from './db';
import { defaultSettings } from './study';

const endpoint = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const cloudAuth = endpoint && publishableKey
  ? createClient(endpoint, publishableKey, { auth: { detectSessionInUrl: false } }).auth : undefined;

export async function signIn(email: string, password: string) {
  const { error } = await cloudAuth!.signInWithPassword({ email: email.trim(), password });
  if (!error) return;
  if (error.status === 429) throw new Error('Too many sign-in attempts. Try again shortly.');
  if (error.status === 400 || error.status === 401 || error.status === 403) {
    throw new Error('Sign-in failed. Check your email and password.');
  }
  throw new Error('Sign-in is unavailable. Check your connection and try again.');
}

async function request(path: string, session: AuthSession, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set('apikey', publishableKey!);
  headers.set('Authorization', `Bearer ${session.access_token}`);
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000);
  const response = await fetch(new URL(path, endpoint!), { ...options, headers, signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`Cloud request failed (HTTP ${response.status}).`);
  return response;
}

export async function exchangeStudy(session: AuthSession, cursor: number, pending: CloudOperation[], signal: AbortSignal) {
  const response = await request('/rest/v1/rpc/sync_lusolex', session, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account_id: session.user.id, after_sequence: cursor, pending, initial_settings: defaultSettings }), signal,
  });
  return response.json();
}

const packKeySchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}@[0-9]+\.[0-9]+\.[0-9]+$/).max(145);
const releaseSchema = z.object({
  pack_key: packKeySchema,
  collection_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/),
  manifest_hash: z.string().regex(/^[0-9a-f]{64}$/),
  object_path: z.string().regex(/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/),
  current_release: z.boolean(),
  title: z.string().min(1).max(200).nullish(),
  locale: z.enum(['pt-BR', 'pt-PT']).nullish(),
  entry_count: z.int().positive().max(50_000).nullish(),
}).refine((release) => release.pack_key.split('@')[0] === release.collection_id);

export type CatalogPack = z.infer<typeof releaseSchema>;

export async function listCloudPacks(session: AuthSession, signal: AbortSignal, pinned?: string) {
  const params = new URLSearchParams(pinned
    ? { pack_key: `eq.${packKeySchema.parse(pinned)}` }
    : { current_release: 'eq.true', order: 'collection_id.asc' });
  const response = await request(`/rest/v1/study_pack_releases?${params}`, session, { signal });
  return z.array(releaseSchema).max(500).parse(await response.json());
}

export async function installCloudPack(database: StudyDatabase, session: AuthSession, row: CatalogPack, signal?: AbortSignal) {
  const current = await database.packs.get(row.pack_key);
  if (current?.manifestHash === row.manifest_hash) return current;
  if (current) throw new Error('A cloud pack differs from the installed version.');
  const path = row.object_path.split('/').map(encodeURIComponent).join('/');
  const file = await request(`/storage/v1/object/authenticated/lusolex-packs/${path}`, session, { signal });
  if (Number(file.headers.get('Content-Length')) > MAX_BUNDLE_BYTES) throw new Error('Cloud pack exceeds the supported size.');
  const { pack, assets } = await verifyPackFile(await file.blob());
  signal?.throwIfAborted();
  if (pack.key !== row.pack_key || pack.manifestHash !== row.manifest_hash
    || (row.title && pack.title !== row.title) || (row.locale && pack.locale !== row.locale)
    || (row.entry_count && pack.entries.length !== row.entry_count)) throw new Error('Cloud pack verification failed.');
  await installPack(pack, assets, database);
  return pack;
}
