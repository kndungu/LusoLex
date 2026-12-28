import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';

const auth = vi.hoisted(() => ({ getSession: vi.fn(), refreshSession: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth }) }));

function session(token: string, userId = 'learner'): Session {
  return { access_token: token, user: { id: userId } } as Session;
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.test');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'fixture-public-key');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('refreshes an expired learner token once and retries the requested catalog', async () => {
  const expired = session('old-token');
  const current = session('fresh-token');
  auth.getSession.mockResolvedValue({ data: { session: expired } });
  auth.refreshSession.mockResolvedValue({ data: { session: current } });
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: URL, options: RequestInit) => {
    calls.push(new Headers(options.headers).get('Authorization') ?? '');
    return calls.length === 1 ? new Response(null, { status: 401 }) : Response.json([]);
  }));
  const { listCloudPacks } = await import('./cloud');
  await expect(listCloudPacks(expired, new AbortController().signal, 'fixture@1.0.0')).resolves.toEqual([]);
  expect(auth.refreshSession).toHaveBeenCalledTimes(1);
  expect(calls).toEqual(['Bearer old-token', 'Bearer fresh-token']);
});

it('does not retry a rejected request using a different learner’s credentials', async () => {
  auth.getSession.mockResolvedValue({ data: { session: session('other-token', 'other-learner') } });
  const fetch = vi.fn(async () => new Response(null, { status: 401 }));
  vi.stubGlobal('fetch', fetch);
  const { listCloudPacks } = await import('./cloud');
  await expect(listCloudPacks(session('old-token'), new AbortController().signal, 'fixture@1.0.0')).rejects.toThrow('HTTP 401');
  expect(auth.refreshSession).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('installs a fresh private source and its map atomically using the full nested transaction', async () => {
  const { StudyDatabase, initialize } = await import('./db');
  const { importSource, hashSource } = await import('./source-pack');
  const document = importSource('song','A rua acorda.');
  const id = 'source-'+'a'.repeat(64);
  const row = {collection_id:id,pack_key:id+'@1.0.0',source_id:await hashSource(document),title:'Original test song',locale:'pt-PT' as const,entry_count:1,current_release:true};
  const cards=[{sense:{kind:'draft',id:'draft-'+'b'.repeat(64),word:'rua',meaning:'street'},anchors:[{segment:0,start:2,end:5}]}];
  vi.stubGlobal('fetch', vi.fn(async (url:URL) => url.pathname.endsWith('study_source_releases') ? Response.json([{definition:cards}]) : Response.json([{source:document}])));
  const database = new StudyDatabase(crypto.randomUUID(),'learner');
  try {
    await initialize(database);
    const { installCloudPack }=await import('./cloud');
    const pack=await installCloudPack(database,session('test'),row);
    expect(pack.id).toBe(id);
    expect((await database.sourceMaps.get(pack.key))?.document).toEqual(document);
    expect((await database.collections.get(id))?.packKey).toBe(pack.key);
    await expect(installCloudPack(database,session('test'),row)).resolves.toMatchObject({id});
  } finally {await database.delete();}
});
