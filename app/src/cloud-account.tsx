import { LoginForm, PasswordForm } from './email-access';
import { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import type { Session as AuthSession } from '@supabase/supabase-js';
import { makeBackup, mergeStudyHistory } from './backup';
import { GuestPackCopy } from './guest-pack-copy';
import { cloudSourceAuthoring, authStorageKey, hasLocalAccount, cloudAuth, exchangeStudy, installCloudPack, listCloudPacks, type CatalogPack } from './cloud';
import { syncStudy } from './cloud-sync';
import { availableCourses,downloadCourse,downloadPinnedCourse } from './course-library';
import { starterId } from './public-courses';
import { db, installPack, initialize, initialCloudState, queueCloud, readStudy, reconcileDownloadedSessions, selectCloudCollection, updateSettings, type StudyDatabase } from './db';
import { digest } from './pack';
import { defaultSettings } from './study';

let signingOut = false;

export function useCloudSession() {
  const [session, setSession] = useState<AuthSession | null | undefined>(cloudAuth && hasLocalAccount() ? undefined : null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!cloudAuth) return;
    const load = cloudAuth;
    let signedIn = false, disposed = false, starting = false;
    let unsubscribe: (()=>void) | undefined;
    function connect() {
      if (disposed || starting || unsubscribe || (!hasLocalAccount() && location.hash!=='#settings')) return;
      starting = true;
      void load().then(auth=>{
        if (disposed) return;
        const {data} = auth.onAuthStateChange((event,current)=>{
          if (disposed) return;
          if (current) setError('');
          else if (event === 'SIGNED_OUT' && signedIn && !signingOut)
            setError('Your session ended. You’re now studying as a guest. Sign in again to resume your account.');
          signedIn = Boolean(current);
          setSession(current);
        });
        unsubscribe=()=>data.subscription.unsubscribe();
      }).catch(()=>{
        if (!disposed) {
          setError('Account access is unavailable. You’re studying as a guest. Reconnect and reopen Settings.');
          setSession(null);
        }
      }).finally(()=>{starting=false;});
    }
    const changed=(event:StorageEvent)=>{if(event.key===authStorageKey) connect();};
    window.addEventListener('hashchange',connect);
    window.addEventListener('storage',changed);
    window.addEventListener('online',connect);
    connect();
    return ()=>{
      disposed=true;
      unsubscribe?.();
      window.removeEventListener('hashchange',connect);
      window.removeEventListener('storage',changed);
      window.removeEventListener('online',connect);
    };
  }, []);
  return { session, error };
}

export function useCloudSync(database: StudyDatabase, session?: AuthSession, feedVersion='') {
  const latest = useRef(session);
  latest.current = session;
  const [syncError, setSyncError] = useState('');
  const [pending, setPending] = useState(0);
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
      if (!navigator.onLine) return;
      if (running) { rerun = true; forceCatalog ||= force; return; }
      running = true;

      // Fetch the catalog even if the device has pending or incompatible study history.
      const catalog = force || Date.now() - lastCatalog > 60_000
        ? refreshCatalog(auth) : Promise.resolve();
      try {
        try {
          await syncStudy(database, (cursor, pending) => exchangeStudy(auth, cursor, pending, abort.signal), abort.signal);
          if (!abort.signal.aborted) {
            setHydrated(true);
            setSyncError('');
          }
        } catch {
          if (!abort.signal.aborted && navigator.onLine) setSyncError('Progress couldn’t sync with your account. We’ll retry automatically.');
        }
        await catalog;
        abort.signal.throwIfAborted();
        const activeAuth = latest.current;
        if (!activeAuth || activeAuth.user.id !== userId) return;
        const [installed, preferences, sessions] = await Promise.all([
          database.collections.toArray(), database.cloudState.get('sync'), database.sessions.toArray(),
        ]);
        const chosen = new Set([...installed.map(({ id }) => id), ...(preferences?.enrolled ?? []), preferences?.selection]);
        for (const item of availableCourses()) {
          if (!chosen.has(item.id) || installed.some(row=>row.id===item.id)) continue;
          const pack=await downloadCourse(item,abort.signal).catch(()=>undefined);
          if(!pack) continue;
          abort.signal.throwIfAborted();
          await installPack(pack,[],database);
        }
        for (const release of releases.filter(({ collection_id }) => chosen.has(collection_id))
          .sort((a, b) => Number(b.collection_id === preferences?.selection) - Number(a.collection_id === preferences?.selection))) {
          await installCloudPack(database, activeAuth, release, abort.signal).catch(() => { /* Keep serving downloaded packs. */ });
        }
        const sessionKeys = new Set(sessions.flatMap(({ packKey, prompts }) => prompts.map((prompt) => prompt.packKey ?? packKey)));
        for (const packKey of sessionKeys) {
          if (await database.packs.get(packKey)) continue;
          try {
            if(packKey.startsWith('public-')){
              const fallback=await downloadPinnedCourse(packKey,abort.signal);
              abort.signal.throwIfAborted();
              await installPack(fallback,[],database);
              continue;
            }
            const release = (await listCloudPacks(activeAuth, abort.signal, packKey)).find((row) => row.pack_key === packKey);
            if (release) await installCloudPack(database, activeAuth, release, abort.signal);
          } catch { /* An unavailable release should not prevent syncing other collections. */ }
        }
        await reconcileDownloadedSessions(database);
      } catch {
        if (!abort.signal.aborted && navigator.onLine) setSyncError('Progress couldn’t sync with your account. We’ll retry automatically.');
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
    const watch = liveQuery(() => database.outbox.count()).subscribe({
      next(count) {
        setPending(count);
        if (!count) return;
        clearTimeout(timer);
        timer = setTimeout(() => { void synchronize(); }, 400);
      },
      error() { if (!abort.signal.aborted) setSyncError('Local progress storage is unavailable. Try syncing again.'); },
    });
    run.current = refresh;
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    const poll = setInterval(() => { if (!document.hidden) void synchronize(); }, 60_000);
    void synchronize(true);

    return () => {
      abort.abort();
      run.current = () => {};
      watch.unsubscribe();
      clearTimeout(timer);
      clearInterval(poll);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [database, userId]);

  const previousFeed=useRef(feedVersion);
  useEffect(()=>{
    if(previousFeed.current!==feedVersion)run.current();
    previousFeed.current=feedVersion;
  },[feedVersion]);
  return { pending, syncError, hydrated, catalog, catalogState, syncNow: () => run.current() };
}

async function guestTransfer(){
  const source=await readStudy(db);
  const backup=await makeBackup(db,false,source);
  const revision=await digest(new TextEncoder().encode(JSON.stringify([
    backup.reviews.map(r=>r.id),backup.introductions,backup.seeds,backup.releases,backup.settings,
  ])).buffer);
  return {backup,source,revision};
}

export async function bringLocalProgress(database: StudyDatabase, selection?: string | null, confirmedRevision?:string) {
  await initialize(db);
  const {backup,source,revision}=await guestTransfer();
  if(confirmedRevision && revision!==confirmedRevision) throw new Error('Guest progress changed. Reopen Settings to check it before merging.');
  const assets=source.releases.some(p=>p.kind!=='source' && p.kind!=='practice' && !availableCourses().some(c=>c.id===p.id))
    ? await db.assets.toArray() : [];
  await database.transaction('rw', [
    database.reviews, database.reviewWords, database.reviewDays, database.historyState, database.introductions, database.progress, database.cloudState, database.settings, database.outbox,
    database.sessions, database.packs, database.assets, database.collections,
  ], async () => {
    const current = await database.cloudState.get('sync') ?? initialCloudState;
    if (current.guestRevision===revision) return;
    // Transfer the device's existing offline copy without uploading content or changing the guest database.
    const localOnly=new Set(source.releases.filter(p=>p.kind==='source').map(p=>p.key));
    for (const pack of source.releases) {
      if(localOnly.has(pack.key)) continue;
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
    const existing = (await database.settings.get('settings'))?.value;
    // Keep established preferences. updateSettings merges sentence events independently.
    await updateSettings((current.cursor || current.migrated) && existing ? {
      ...existing, sentenceReviews:backup.settings.sentenceReviews,
      sentenceCompletions:backup.settings.sentenceCompletions,
      reviewSnoozes:backup.settings.reviewSnoozes,
      activityGoals:{...backup.settings.activityGoals,...existing.activityGoals},
    } : backup.settings, database);
    for(const item of availableCourses()) {
      if(source.packs.some(p=>p.id===item.id) && !current.enrolled?.includes(item.id))
        await selectCloudCollection(database,item.id);
    }
    if (selection || source.packs.length > 1) {
      const selected = source.packs.find(pack => pack.id===selection && !localOnly.has(pack.key)) ?? source.packs.find(pack => pack.kind!=='practice' && !localOnly.has(pack.key));
      if (current.selection || selected) await selectCloudCollection(database, current.selection ?? selected!.id);
    }
    for (const session of current.migrated ? [] : source.sessions) {
      if(localOnly.has(session.packKey) || session.prompts.some(prompt=>localOnly.has(prompt.packKey ?? session.packKey))) continue;
      if (await database.sessions.get(session.id)) continue;
      await database.sessions.put(session);
      await queueCloud(database, 'pack-session', session.id, session);
    }
    await database.cloudState.put({ ...(await database.cloudState.get('sync') ?? current), migrated: true, guestRevision:revision });
  });
}

export function CloudAccount({ account, pending, hydrated, syncNow, busy, guestRevision, error, onMigrate, perform }: {
  account?: AuthSession; pending:number; hydrated: boolean; syncNow: () => void; busy: boolean;
  guestRevision?: string; error: string; onMigrate: (revision:string) => Promise<void>; perform: (action: () => Promise<void>) => void;
}) {
  const [keys,setKeys]=useState<string[]>([]);
  const [previewError,setPreviewError]=useState(false);
  const [preview,setPreview]=useState<{revision:string;words:number;answers:number;sentences:number}>();
  const userId = account?.user.id;
  useEffect(() => {
    setPreview(undefined);
    setKeys([]);
    setPreviewError(false);
    if (!userId || !hydrated) return;
    let active=true;
    void guestTransfer().then(({backup,source,revision})=>{
      if(!active)return;
      setKeys(source.packs.filter(p=>p.kind==='source').map(p=>p.key));
      if(revision===guestRevision)return;
      const {reviews,introductions,config,sessions,packs}=source;
      if(reviews.length || introductions.length || sessions.length || backup.reviews.length ||
        packs.some(p=>p.kind!=='practice' && p.kind!=='source' && p.id!==starterId) || JSON.stringify(config)!==JSON.stringify(defaultSettings))
        setPreview({revision,words:introductions.length,answers:reviews.length,sentences:Object.keys(config.sentenceCompletions??{}).length});
    }).catch(()=>{if(active)setPreviewError(true);});
    return ()=>{active=false;};
  },[guestRevision,userId,hydrated]);
  if (!cloudAuth) return null;
  const auth = cloudAuth;
  const canMigrate = hydrated && preview;

  return <section className="panel section-panel" aria-labelledby="account-heading">
    <h2 id="account-heading">LusoLex account</h2>
    {error && <p className="message error">{error}</p>}
    {account ? <>
      <p>{account.user.email}</p>
      <p className="muted">{pending ? 'Changes are saved on this browser and waiting to sync.' : hydrated ? 'Progress syncs automatically.' : 'Connecting to your account…'}</p>
      {previewError && <p role="alert">Couldn’t read this browser’s guest history. Reopen Settings to retry.</p>}
      {canMigrate && <p className="muted">Guest history on this browser includes {canMigrate.words} words, {canMigrate.answers} answers and {canMigrate.sentences} sentences. Only merge if this is your own progress. Duplicate answers are skipped. Existing account preferences take priority. This merge leaves guest-created packs and recordings on this device.</p>}
      <div className="button-group">
        {canMigrate && <button className="button secondary" disabled={busy}
          onClick={() => perform(()=>onMigrate(canMigrate.revision))}>Bring this device’s progress</button>}
        <button className="button secondary" disabled={busy} onClick={syncNow}>Sync now</button>
        <button className="button subtle" disabled={busy} onClick={() => perform(async () => {
          if (pending && !window.confirm('Some changes are still on this browser. Sign back in here to finish syncing them. Sign out anyway?')) return;
          signingOut = true;
          try {
            const { error } = await (await auth()).signOut({ scope: 'local' });
            if (error) throw error;
            location.hash = 'today';
          } finally { signingOut = false; }
        })}>Sign out</button>
      </div>
      {cloudSourceAuthoring && keys.length>0 && <GuestPackCopy account={account} keys={keys} busy={busy} syncNow={syncNow} perform={perform}/>}
      <details><summary>Change password</summary><PasswordForm userId={account.user.id}/></details>
    </> : <LoginForm/>}
  </section>;
}
