import {applyPublicAudio, publicSourceEntries} from './guest-source';
import { enrichSharedPack } from './shared-cards';
import type { Session as AuthSession } from '@supabase/supabase-js';
import { z } from 'zod';
import { MAX_BUNDLE_BYTES, verifyPackFile } from './pack';
import { isCoreRelease, portugueseCore, portugueseCoreKey } from './portuguese-core';
import { installPack, type CloudOperation, type StudyDatabase } from './db';
import { defaultSettings } from './study';
import { isCuratedSource, hashSource, materializeSourcePack, sourceCardsSchema, sourceDocumentSchema, sourceReleaseSchema,
  type LexiconSense, type SourceCard, type SourceDocument, type SourceRelease } from './source-pack';
import type { Locale, Pack } from './pack';

const endpoint = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const cloudSourceAuthoring = import.meta.env.VITE_LUSOLEX_SOURCE_PACKS === 'true';

export const authStorageKey = endpoint ? 'sb-' + new URL(endpoint).hostname.split('.')[0] + '-auth-token' : '';
export function hasLocalAccount() {
  try { return Boolean(authStorageKey && localStorage.getItem(authStorageKey)); }
  catch { return true; } // Let the provider check when browser storage is restricted.
}
async function createAuth() {
  const {createClient} = await import('@supabase/supabase-js');
  return createClient(endpoint!,publishableKey!,{auth:{
    storageKey:authStorageKey,detectSessionInUrl:false,flowType:'pkce',
  }}).auth;
}
let pendingAuth: ReturnType<typeof createAuth> | undefined;
export const cloudAuth = endpoint && publishableKey ? () =>
  pendingAuth ??= createAuth().catch(error=>{pendingAuth=undefined;throw error;}) : undefined;

export async function signIn(email: string, password: string) {
  const { error } = await (await cloudAuth!()).signInWithPassword({ email: email.trim(), password });
  if (!error) return;
  if (error.status === 429) throw new Error('Too many sign-in attempts. Try again shortly.');
  if (error.status === 400 || error.status === 401 || error.status === 403) {
    throw new Error('Sign-in failed. Check your email and password.');
  }
  throw new Error('Sign-in is unavailable. Check your connection and try again.');
}

export async function request(path: string, session: AuthSession, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set('apikey', publishableKey!);
  headers.set('x-client-info', 'lusolex-epoch-' + String((session as AuthSession & {lusolexEpoch?:number}).lusolexEpoch ?? 0));
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000);
  const send = (token: string) => {
    headers.set('Authorization', `Bearer ${token}`);
    return fetch(new URL(path, endpoint!), { ...options, headers, signal, cache: 'no-store' });
  };

  let response = await send(session.access_token);
  if (response.status === 401 && cloudAuth) {
    // The device may have resumed with an expired token, or another tab may just have refreshed it.
    const { data } = await (await cloudAuth()).getSession();
    let current = data.session;
    if (current?.user.id === session.user.id && current.access_token === session.access_token) {
      current = (await (await cloudAuth()).refreshSession()).data.session;
    }
    if (current?.user.id === session.user.id && current.access_token !== session.access_token) {
      signal.throwIfAborted();
      response = await send(current.access_token);
    }
  }
  if (!response.ok) throw new Error(`Cloud request failed (HTTP ${response.status}).`);
  return response;
}

export async function exchangeStudy(session: AuthSession, cursor: number, pending: CloudOperation[], signal: AbortSignal) {
  const response = await request('/rest/v1/rpc/sync_lusolex_v2', session, {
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

type PublishedPack = z.infer<typeof releaseSchema>;
export type CatalogPack = PublishedPack | SourceRelease;

async function listPublishedPacks(session: AuthSession, signal?: AbortSignal, pinned?: string) {
  const params = new URLSearchParams(pinned
    ? { pack_key: `eq.${packKeySchema.parse(pinned)}` }
    : { current_release: 'eq.true', order: 'collection_id.asc' });
  const response = await request(`/rest/v1/study_pack_releases?${params}`, session, { signal });
  return z.array(releaseSchema).max(500).parse(await response.json());
}

const sourceCatalogFields = 'collection_id,pack_key,source_id,title,locale,entry_count,current_release,cover';

async function listSourceReleases(session: AuthSession, signal?: AbortSignal, pinned?: string) {
  const params = new URLSearchParams({ select: sourceCatalogFields, ...(pinned
    ? { pack_key: `eq.${packKeySchema.parse(pinned)}` }
    : { current_release: 'eq.true', order: 'title.asc' }) });
  const result = await request(`/rest/v1/study_source_releases?${params}`, session, { signal });
  return z.array(sourceReleaseSchema).max(500).parse(await result.json());
}

export async function listCloudPacks(session: AuthSession, signal: AbortSignal, pinned?: string): Promise<CatalogPack[]> {
  if (cloudSourceAuthoring && pinned?.startsWith('source-')) return listSourceReleases(session, signal, pinned);
  if (!cloudSourceAuthoring || pinned) return listPublishedPacks(session, signal, pinned);
  const [published, personal] = await Promise.all([listPublishedPacks(session, signal), listSourceReleases(session, signal)]);
  return [...published, ...personal];
}

async function fetchPublishedPack(session: AuthSession, row: PublishedPack, signal?: AbortSignal) {
  const path = row.object_path.split('/').map(encodeURIComponent).join('/');
  const file = await request(`/storage/v1/object/authenticated/lusolex-packs/${path}`, session, { signal });
  if (Number(file.headers.get('Content-Length')) > MAX_BUNDLE_BYTES) throw new Error('Cloud pack exceeds the supported size.');
  const result = await verifyPackFile(await file.blob());
  const { pack } = result;
  signal?.throwIfAborted();
  if (pack.key !== row.pack_key || pack.manifestHash !== row.manifest_hash
    || (row.title && pack.title !== row.title) || (row.locale && pack.locale !== row.locale)
    || (row.entry_count && pack.entries.length !== row.entry_count)) throw new Error('Cloud pack verification failed.');
  return result;
}

async function loadLexiconPack(database: StudyDatabase, session: AuthSession, packKey: string, signal?: AbortSignal, cachedOnly = false) {
  const [installed, cached] = await Promise.all([database.packs.get(packKey), database.lexiconPacks.get(packKey)]);
  if (installed ?? cached) return enrichSharedPack((installed ?? cached)!);
  if (cachedOnly) throw new Error('Dictionary download required');
  const [row] = await listPublishedPacks(session, signal, packKey);
  if (!row) throw new Error('An authorized shared lexicon release is unavailable.');
  const { pack, assets } = await fetchPublishedPack(session, row, signal);
  await database.transaction('rw', database.lexiconPacks, database.assets, async () => {
    await database.assets.bulkPut(assets);
    await database.lexiconPacks.put(pack);
  });
  return enrichSharedPack(pack);
}

export async function loadSharedLexicon(database: StudyDatabase, session: AuthSession, signal?: AbortSignal, cachedOnly = false) {
  const [result, published] = await Promise.all([
    request('/rest/v1/study_lexicon_sources?select=pack_key&order=priority.asc', session, { signal }),
    listPublishedPacks(session, signal),
  ]);
  const current = new Map(published.map((row) => [row.collection_id, row.pack_key]));
  const rows = z.array(z.object({ pack_key: packKeySchema })).parse(await result.json());
  const senses = new Map<string, LexiconSense>();
  for (const { pack_key } of rows) {
    const newest = current.get(pack_key.split('@')[0]) ?? pack_key;
    const pack = await loadLexiconPack(database, session, newest, signal, cachedOnly);
    for (const entry of pack.entries) {
      if (!senses.has(entry.id)) senses.set(entry.id, { entry, packKey: pack.key });
    }
  }
  for (const entry of portugueseCore) {
    const established = senses.get(entry.id);
    if (established) {
      established.entry = { ...established.entry, forms: [...new Set([...established.entry.forms, ...entry.forms])] };
    } else senses.set(entry.id, { entry, packKey: portugueseCoreKey, general: true });
  }
  return [...senses.values()];
}

async function installSourceRelease(database: StudyDatabase, session: AuthSession, row: SourceRelease, signal?: AbortSignal) {
  const current = await database.packs.get(row.pack_key);
  if (current && await database.sourceMaps.get(row.pack_key)) {
    if (row.cover && current.cover !== row.cover) {
      // Cover art is presentation metadata; an installed lesson keeps its original release identity.
      const updated = { ...current, cover: row.cover };
      await database.packs.put(updated);
      return updated;
    }
    return current;
  }
  const [definition, document] = await Promise.all([
    request(`/rest/v1/study_source_releases?select=definition&pack_key=eq.${encodeURIComponent(row.pack_key)}`, session, { signal }),
    request(`/rest/v1/study_source_documents?select=source&source_id=eq.${row.source_id}`, session, { signal }),
  ]);
  const [rawCards] = await definition.json();
  const [rawSource] = await document.json();
  const cards = sourceCardsSchema.parse(rawCards?.definition);
  const source = sourceDocumentSchema.parse(rawSource?.source);
  const publicEntries = cards.some(({sense})=>sense.kind==='canonical' && sense.packKey.startsWith('public-'))
    ? await publicSourceEntries() : undefined;
  const shards = new Map<string, Pack>();
  for (const { sense } of cards) {
    if (sense.kind === 'canonical' && !sense.packKey.startsWith('public-') && !isCoreRelease(sense.packKey) && !shards.has(sense.packKey)) {
      shards.set(sense.packKey, await loadLexiconPack(database, session, sense.packKey, signal));
    }
  }
  const pack = await materializeSourcePack(row, source, cards,
    (key, id) => publicEntries?.get(key+'|'+id)?.entry ?? (isCoreRelease(key) ? portugueseCore : shards.get(key)?.entries)?.find((entry) => entry.id === id));
  if(publicEntries)applyPublicAudio(pack,cards,publicEntries);
  signal?.throwIfAborted();
  await database.transaction('rw', [database.packs, database.assets, database.collections, database.sourceMaps, database.settings, database.outbox, database.cloudState], async () => {
    await installPack(pack, [], database);
    await database.sourceMaps.put({ packKey: pack.key, document: source, cards });
  });
  return enrichSharedPack(pack);
}

export async function installCloudPack(database: StudyDatabase, session: AuthSession, row: CatalogPack, signal?: AbortSignal) {
  if ('source_id' in row) return installSourceRelease(database, session, row, signal);
  const current = await database.packs.get(row.pack_key);
  if (current?.manifestHash === row.manifest_hash) return current;
  if (current) throw new Error('A cloud pack differs from the installed version.');
  const { pack, assets } = await fetchPublishedPack(session, row, signal);
  await installPack(pack, assets, database);
  return pack;
}

export async function saveSourcePack(database: StudyDatabase, session: AuthSession,
  title: string, locale: Locale, document: SourceDocument, cards: SourceCard[], existingId?: string) {
  if (existingId && isCuratedSource(document)) throw new Error('This collection has a curated word list.');
  const sourceId = await hashSource(document);
  const collectionId = existingId ?? 'source-' + await hashSource({ sourceId, title, locale });
  const response = await request('/rest/v1/rpc/save_lusolex_source_pack', session, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source_key: sourceId, pack_id: collectionId, pack_title: title, pack_locale: locale,
      document, card_selection: sourceCardsSchema.parse(cards) }),
  });
  const key = packKeySchema.parse(await response.json());
  const [row] = await listSourceReleases(session, undefined, key);
  if (!row || row.collection_id !== collectionId) throw new Error('The saved release could not be verified.');
  return installSourceRelease(database, session, row);
}


export async function registrationOpen(signal: AbortSignal) {
  const response = await fetch(new URL('/auth/v1/settings', endpoint!), {
    headers: { apikey: publishableKey! }, cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) throw new Error('Account settings unavailable');
  const settings = await response.json();
  return settings.disable_signup === false && settings.external?.email === true;
}
