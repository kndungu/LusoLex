import Dexie from 'dexie';
import type { Session } from '@supabase/supabase-js';
import { cloudAuth, request } from './cloud';

export type AccountSession = Session & { lusolexEpoch?: number };
export const accountEpochKey = (id: string) => 'lusolex.account.epoch:' + id;
export const accountDatabaseName = (id: string, epoch: number) => 'lusolex-account-' + id + (epoch ? '-epoch-' + epoch : '');
export function storedEpoch(id: string) {
  try {
    const n = Number(localStorage.getItem(accountEpochKey(id)) ?? 0);
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
  } catch { return 0; }
}
export function rememberEpoch(id: string, epoch: number) {
  try { localStorage.setItem(accountEpochKey(id), String(epoch)); } catch { /* Memory still protects the active workspace. */ }
}
export async function fetchAccountEpoch(account: Session, signal?: AbortSignal): Promise<number> {
  const result = await request('/rest/v1/rpc/get_lusolex_epoch', account, { method: 'POST', headers: {'Content-Type':'application/json'}, body:'{}', signal });
  const epoch: unknown = await result.json();
  if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 0) throw new Error('Invalid account version.');
  return epoch;
}
export async function resetAccount(account: AccountSession, confirmation: string) {
  const response = await request('/rest/v1/rpc/reset_lusolex_account', account, {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({confirmation}),
  });
  const epoch: unknown = await response.json();
  if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch <= (account.lusolexEpoch ?? 0)) throw new Error('Could not confirm account reset. Reopen LusoLex to check the account.');
  rememberEpoch(account.user.id, epoch);
  return epoch;
}
const isDatabase = (name: string) => name === 'lusolex' || /^lusolex-account-[a-f0-9-]+(?:-epoch-\d+)?$/i.test(name);
const belongsTo = (name: string, id: string) => name === accountDatabaseName(id, 0) || name.startsWith(accountDatabaseName(id, 0) + '-epoch-');
export async function removeDeviceData(accountId?: string, keepEpoch?: number) {
  const names = (await Dexie.getDatabaseNames()).filter(name => accountId ? belongsTo(name,accountId) && name !== accountDatabaseName(accountId,keepEpoch ?? 0) : isDatabase(name));
  if (!accountId && cloudAuth && (await (await cloudAuth()).getSession()).data.session) {
    const { error } = await (await cloudAuth()).signOut({scope:'local'});
    if (error) throw error;
  }
  for (const name of names) await Dexie.delete(name);
  for (const storage of [localStorage, sessionStorage]) {
    for (const key of Object.keys(storage)) {
      if (!key.startsWith('lusolex.') && !key.startsWith('lusolex-')) continue;
      if (!accountId || names.some(name => key.includes(name))) storage.removeItem(key);
    }
  }
}

export const appScope = () => new URL(import.meta.env.BASE_URL, location.origin).href;
export function isAppCache(name: string, scope: string) {
  return name.startsWith('workbox-') && name.endsWith(scope) || name === 'lusolex-media-v1-' + new URL(scope).pathname || name === 'lusolex-crests-v1-' + new URL(scope).pathname || name === 'club-crests';
}

export async function ensureOnline() {
  const response = await fetch(new URL('maintenance-version.json', appScope()), { cache:'no-store', signal:AbortSignal.timeout(10000) });
  if (!response.ok || !(await response.json()).version) throw new Error('Unable to reach the latest LusoLex version. Try again online.');
}

export async function refreshApp(clearMedia = false) {
  await ensureOnline();
  const scope = appScope();
  if ('serviceWorker' in navigator) {
    const registration = (await navigator.serviceWorker.getRegistrations()).find(r=>r.scope===scope);
    await registration?.unregister();
  }
  if ('caches' in window) {
    for (const name of await caches.keys()) {
      if (isAppCache(name,scope) && (clearMedia || name.startsWith('workbox-'))) await caches.delete(name);
    }
  }
  location.replace(scope + '?reload=' + Date.now() + '#today');
}
