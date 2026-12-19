import { useEffect, useRef, useState, type FormEvent } from 'react';
import { liveQuery } from 'dexie';
import type { Session as AuthSession } from '@supabase/supabase-js';
import { makeBackup, mergeStudyHistory } from './backup';
import { cloudAuth, exchangeStudy, installCloudPack, listCloudPacks, signIn, type CatalogPack } from './cloud';
import { syncStudy } from './cloud-sync';
import { db, initialize, initialCloudState, queueCloud, readStudy, selectCloudCollection, updateSettings, type StudyDatabase } from './db';
import { defaultSettings } from './study';

export function useCloudSession() {
  const [session, setSession] = useState<AuthSession | null | undefined>(cloudAuth ? undefined : null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!cloudAuth) return;
    const { data } = cloudAuth.onAuthStateChange((_event, current) => setSession(current));
    void cloudAuth.getSession().then(({ error }) => {
      if (error) setError(error.message);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return { session, error };
}

export function useCloudSync(database: StudyDatabase, session?: AuthSession) {
  const latest = useRef(session);
  latest.current = session;
  const [status, setStatus] = useState('Waiting to sync');
  const [hydrated, setHydrated] = useState(false);
  const [catalog, setCatalog] = useState<CatalogPack[]>([]);
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const run = useRef<() => void>(() => {});
  const userId = session?.user.id;

  useEffect(() => {
    if (!userId) return;
    const abort = new AbortController();
    let running = false;
    let rerun = false;
    let forceCatalog = false;
    let timer: ReturnType<typeof setTimeout>;
    let lastCatalog = 0;
    let releases: CatalogPack[] = [];

    async function refreshCatalog(auth: AuthSession) {
      try {
        releases = await listCloudPacks(auth, abort.signal);
        if (abort.signal.aborted) return;
        setCatalog(releases);
        setCatalogState('ready');
        lastCatalog = Date.now();
      } catch {
        lastCatalog = 0;
        if (!abort.signal.aborted) setCatalogState('unavailable');
      }
    }

    async function synchronize(force = false) {
      if (abort.signal.aborted) return;
      const auth = latest.current;
      if (!auth || auth.user.id !== userId) return;
      if (!navigator.onLine) { setStatus('Offline · changes will sync when you reconnect'); return; }
      if (running) { rerun = true; forceCatalog ||= force; return; }
      running = true;
      setStatus('Syncing…');

      // Fetch the catalog even if the device has pending or incompatible study history.
      const catalog = force || Date.now() - lastCatalog > 60_000
        ? refreshCatalog(auth) : Promise.resolve();
      try {
        try {
          await syncStudy(database, (cursor, pending) => exchangeStudy(auth, cursor, pending, abort.signal), abort.signal);
          if (!abort.signal.aborted) {
            setHydrated(true);
            setStatus('Synced');
          }
        } catch {
          if (!abort.signal.aborted) setStatus('Sync paused · changes are saved on this device');
        }
        await catalog;
        abort.signal.throwIfAborted();
        const activeAuth = latest.current;
        if (!activeAuth || activeAuth.user.id !== userId) return;
        const [installed, preferences, sessions] = await Promise.all([
          database.collections.toArray(), database.cloudState.get('sync'), database.sessions.toArray(),
        ]);
        const chosen = new Set([...installed.map(({ id }) => id), ...(preferences?.enrolled ?? []), preferences?.selection]);
        for (const release of releases.filter(({ collection_id }) => chosen.has(collection_id))
          .sort((a, b) => Number(b.collection_id === preferences?.selection) - Number(a.collection_id === preferences?.selection))) {
          await installCloudPack(database, activeAuth, release, abort.signal).catch(() => { /* Keep serving downloaded packs. */ });
        }
        const sessionKeys = new Set(sessions.flatMap(({ packKey, prompts }) => prompts.map((prompt) => prompt.packKey ?? packKey)));
        for (const packKey of sessionKeys) {
          if (await database.packs.get(packKey)) continue;
          try {
            const release = (await listCloudPacks(activeAuth, abort.signal, packKey)).find((row) => row.pack_key === packKey);
            if (release) await installCloudPack(database, activeAuth, release, abort.signal);
          } catch { /* An unavailable release should not prevent syncing other collections. */ }
        }
      } catch {
        if (!abort.signal.aborted) setStatus('Sync paused · changes are saved on this device');
      } finally {
        running = false;
        if (rerun && !abort.signal.aborted) {
          const force = forceCatalog;
          rerun = false;
          forceCatalog = false;
          void synchronize(force);
        }
      }
    }

    const refresh = () => { if (!document.hidden) void synchronize(true); };
    const offline = () => setStatus('Offline · changes will sync when you reconnect');
    const watch = liveQuery(() => database.outbox.count()).subscribe({
      next(count) {
        if (!count) return;
        clearTimeout(timer);
        timer = setTimeout(() => { void synchronize(); }, 400);
      },
      error() { if (!abort.signal.aborted) setStatus('Local sync storage is unavailable'); },
    });
    run.current = refresh;
    window.addEventListener('online', refresh);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', refresh);
    const poll = setInterval(() => { if (!document.hidden) void synchronize(); }, 15_000);
    void synchronize(true);

    return () => {
      abort.abort();
      run.current = () => {};
      watch.unsubscribe();
      clearTimeout(timer);
      clearInterval(poll);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [database, userId]);

  return { status, hydrated, catalog, catalogState, syncNow: () => run.current() };
}

export async function bringLocalProgress(database: StudyDatabase, selection?: string | null) {
  await initialize(db);
  const [backup, source, assets] = await Promise.all([makeBackup(db), readStudy(db), db.assets.toArray()]);
  await database.transaction('rw', [
    database.reviews, database.introductions, database.progress, database.cloudState, database.settings, database.outbox,
    database.sessions, database.packs, database.assets, database.collections,
  ], async () => {
    const current = await database.cloudState.get('sync') ?? initialCloudState;
    if (current.migrated) return;
    // Transfer the device's existing offline copy without uploading content or changing the guest database.
    for (const pack of source.releases) {
      const match = await database.packs.get(pack.key);
      if (match && match.manifestHash !== pack.manifestHash) throw new Error('An existing pack version differs between profiles.');
      if (!match) {
        await database.packs.add(pack);
        if (source.packs.some((active) => active.key === pack.key) && !await database.collections.get(pack.id)) {
          await database.collections.add({ id: pack.id, packKey: pack.key });
        }
      }
    }
    if (assets.length) await database.assets.bulkPut(assets);
    await mergeStudyHistory(database, backup, true);
    await updateSettings(backup.settings, database);
    if (selection || source.packs.length > 1) {
      const selected = source.packs.find((pack) => pack.id === selection) ?? source.packs.find((pack) => pack.kind !== 'practice');
      if (selected) await selectCloudCollection(database, selected.id);
    }
    for (const session of source.sessions) {
      if (await database.sessions.get(session.id)) continue;
      await database.sessions.put(session);
      await queueCloud(database, 'pack-session', session.id, session);
    }
    await database.cloudState.put({ ...(await database.cloudState.get('sync') ?? current), migrated: true });
  });
}

export function CloudAccount({ account, status, hydrated, syncNow, busy, migrated, error, onMigrate, perform }: {
  account?: AuthSession; status: string; hydrated: boolean; syncNow: () => void; busy: boolean;
  migrated: boolean; error: string; onMigrate: () => Promise<void>; perform: (action: () => Promise<void>) => void;
}) {
  const [hasLocalProgress, setHasLocalProgress] = useState(false);
  const userId = account?.user.id;
  useEffect(() => {
    if (!userId || migrated) return;
    let active = true;
    void readStudy(db).then(({ reviews, introductions, config, sessions, packs }) => {
      if (active) setHasLocalProgress(Boolean(reviews.length || introductions.length || sessions.length
        || packs.some((pack) => pack.kind !== 'practice') || JSON.stringify(config) !== JSON.stringify(defaultSettings)));
    }).catch(() => { if (active) setHasLocalProgress(false); });
    return () => { active = false; };
  }, [migrated, userId]);
  if (!cloudAuth) return null;
  const auth = cloudAuth;
  const canMigrate = hydrated && hasLocalProgress && !migrated;

  function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const credentials = new FormData(form);
    perform(async () => {
      await signIn(String(credentials.get('email')), String(credentials.get('password')));
      form.reset();
    });
  }

  return <section className="panel section-panel" aria-labelledby="account-heading">
    <h2 id="account-heading">LusoLex account</h2>
    {error && <p className="message error">{error}</p>}
    {account ? <>
      <p>{account.user.email}</p>
      <p className="muted" role="status">{status}</p>
      {canMigrate && <p className="muted">Copy existing practice history and preferences from this device into your account.</p>}
      <div className="button-group">
        {canMigrate && <button className="button secondary" disabled={busy}
          onClick={() => perform(onMigrate)}>Bring this device’s progress</button>}
        <button className="button secondary" disabled={busy} onClick={syncNow}>Sync now</button>
        <button className="button subtle" disabled={busy} onClick={() => perform(async () => {
          const { error } = await auth.signOut({ scope: 'local' });
          if (error) throw error;
          location.hash = 'today';
        })}>Sign out</button>
      </div>
    </> : <>
      <p className="muted">Sign in to sync your library and practice across devices.</p>
      <form className="preferences-form" method="post" onSubmit={submitCredentials}>
        <label className="input-label">Email
          <input type="email" name="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
        </label>
        <label className="input-label">Password
          <input type="password" name="password" autoComplete="current-password" required />
        </label>
        <button className="button primary" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </>}
  </section>;
}
