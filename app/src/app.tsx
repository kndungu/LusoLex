import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { liveQuery } from 'dexie';
import type { Session as AuthSession } from '@supabase/supabase-js';
import { bringLocalProgress, CloudAccount, useCloudSession, useCloudSync } from './cloud-account';
import { cloudAuth, cloudSourceAuthoring, installCloudPack, type CatalogPack } from './cloud';
import { SourceCreator, SourceExplorer } from './source-authoring';
import { StudyDatabaseContext, useStudyDatabase } from './study-database-context';
import brandSymbol from '../../reference/lusolex-icon-library-v1.0.0/masters/symbol-gradient.svg?no-inline';
import filmCover from '../../pilot-media/illustrations/cdd-br-fotografo-v1.webp?no-inline';
import {
  ArrowRight, BookOpenText, ChartNoAxesCombined, Check, ChevronDown,
  CircleHelp, Clapperboard, CloudDownload, DatabaseBackup, FolderInput, LayoutGrid, LibraryBig,
  ListFilter, Plus, RotateCcw, Search, Settings2, Timer, WifiOff, X,
} from 'lucide-react';
import { activatePack, db, endSession, initialize, installPack, readStudy, selectCloudCollection, startSession, StudyDatabase, updateSettings, type StudySnapshot } from './db';
import { makeBackup, previewBackup, restoreBackup, settingsSchema, type Backup } from './backup';
import { AssetImage, AudioButton, localeVoice, useVoices } from './media';
import { syncPackCatalog } from './pack-catalog';
import { verifyPackFile, type Entry, type Pack } from './pack';
import { SessionView } from './session';
import { coverage, dailyPlan, dayKey, isStudyReady, skillLabels } from './study';

const pages = [
  { id: 'today', label: 'Today', icon: LayoutGrid },
  { id: 'library', label: 'Library', icon: LibraryBig },
  { id: 'progress', label: 'Progress', icon: ChartNoAxesCombined },
  { id: 'settings', label: 'Settings', icon: Settings2 },
] as const;
type Page = typeof pages[number]['id'] | 'study';
type Perform = (action: () => Promise<void>) => void;
const number = new Intl.NumberFormat('en');
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });
const dateLabel = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' });
const filmId = 'cidade-de-deus-2002';
const catalogDefaultKey = 'lusolex.catalog.default';
const selectedCollectionKey = 'lusolex.collection.selected';
const collectionKinds: Record<Pack['kind'], string> = {
  practice: 'Practice collection', course: 'Vocabulary course', draft: 'Text draft', pilot: 'Media pilot',
  preview: 'Full-film preview', complete: 'Film collection', source: 'Personal pack',
};

function currentPage(): Page {
  const value = location.hash.slice(1);
  if (value === 'study' || pages.some(({ id }) => id === value)) return value as Page;
  return 'today';
}

function timestamp(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

function downloadJson(value: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Blank({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <section className="panel blank"><div className="section-icon">{icon}</div><h2>{title}</h2><p>{children}</p></section>;
}

export function App() {
  const { session, error } = useCloudSession();
  const userId = session?.user.id;
  const database = useMemo(() => userId ? new StudyDatabase(`lusolex-account-${userId}`, userId) : db, [userId]);
  if (session === undefined) return <main className="page"><p role="status">Opening your library…</p></main>;
  return <StudyDatabaseContext.Provider value={database}>
    <StudyWorkspace key={userId ?? 'guest'} account={session ?? undefined} authError={error} />
  </StudyDatabaseContext.Provider>;
}

function StudyWorkspace({ account, authError }: { account?: AuthSession; authError: string }) {
  const database = useStudyDatabase();
  const [snapshot, setSnapshot] = useState<StudySnapshot>();
  const [fatal, setFatal] = useState('');
  const [page, setPage] = useState<Page>(currentPage);
  const [collection, setCollection] = useState<string | null>(() => {
    try { return localStorage.getItem(selectedCollectionKey); } catch { return null; }
  });
  const [catalogDefault, setCatalogDefault] = useState<string | null>(() => {
    try { return localStorage.getItem(catalogDefaultKey); } catch { return null; }
  });
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const workspace = useRef<HTMLElement>(null);
  const [now, setNow] = useState(() => new Date());
  const voices = useVoices();
  const online = useOnline();
  const cloud = useCloudSync(database, snapshot ? account : undefined);
  const [downloading, setDownloading] = useState<string>();
  const [creatingSource, setCreatingSource] = useState(false);

  useEffect(() => {
    let disposed = false;
    let subscription: { unsubscribe: () => void } | undefined;
    const onError = (problem: unknown) => {
      if (!disposed) setFatal(problem instanceof Error ? problem.message : String(problem));
    };
    void initialize(database).then(async () => {
      if (disposed) return;
      try {
        const catalog = navigator.onLine && !database.account ? await syncPackCatalog(database) : undefined;
        if (catalog && !disposed) {
          setCatalogDefault(catalog.defaultCollection ?? null);
          try {
            if (catalog.defaultCollection) localStorage.setItem(catalogDefaultKey, catalog.defaultCollection);
            else localStorage.removeItem(catalogDefaultKey);
          } catch { /* IndexedDB is enough to use installed collections. */ }
          if (catalog.failures.length) setError(catalog.failures.join(' '));
        }
      } catch (problem) {
        if (!disposed) setError(problem instanceof Error ? problem.message : 'The local pilot could not be loaded.');
      }
      if (disposed) return;
      subscription = liveQuery(() => readStudy(database)).subscribe({
        next: (value) => { if (!disposed) setSnapshot(value); },
        error: onError,
      });
    }).catch(onError);
    const onHash = () => { setPage(currentPage()); window.scrollTo(0, 0); };
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    window.addEventListener('hashchange', onHash);
    return () => {
      disposed = true;
      subscription?.unsubscribe();
      window.removeEventListener('hashchange', onHash);
      clearInterval(timer);
    };
  }, [database]);

  function go(destination: Page) {
    setPage(destination);
    location.hash = destination;
  }

  function selectCollection(id: string) {
    if (account) { perform(() => selectCloudCollection(database, id)); return; }
    selectGuestCollection(id);
  }

  function selectGuestCollection(id: string) {
    setCollection(id);
    try { localStorage.setItem(selectedCollectionKey, id); } catch { /* Keep the current selection in this tab. */ }
  }

  const perform: Perform = (action) => {
    if (running.current) return;
    running.current = true;
    setError('');
    setNotice('');
    setBusy(true);
    void action().then(() => setNow(new Date())).catch((problem: unknown) => {
      setError(problem instanceof Error ? problem.message : String(problem));
    }).finally(() => { running.current = false; setBusy(false); });
  };

  const pack = snapshot?.packs.find((candidate) => candidate.id === (account ? snapshot.cloudState?.selection : collection))
    ?? snapshot?.packs.find((candidate) => !account && candidate.id === catalogDefault)
    ?? snapshot?.packs.find((candidate) => candidate.id === filmId && ['pilot', 'preview', 'complete'].includes(candidate.kind))
    ?? snapshot?.packs[0];
  const session = snapshot?.session;
  const sessionPack = snapshot?.releases.find((candidate) => candidate.key === session?.packKey);
  const hasPracticeAudio = Boolean(pack?.kind === 'practice' && localeVoice(voices, pack.locale));
  function learn(intent: 'learn' | 'review') {
    if (session) return go('study');
    if (!pack) return;
    perform(async () => {
      if (await startSession(pack.key, intent, hasPracticeAudio, new Date(), database)) go('study');
      else setNotice('There is nothing due in this collection.');
    });
  }

  function chooseOnlinePack(release: CatalogPack) {
    if (!account || !online) return;
    perform(async () => {
      setDownloading(release.pack_key);
      try {
        const installed = await installCloudPack(database, account, release);
        await selectCloudCollection(database, installed.id);
        setNotice(`${installed.title} is available offline.`);
        go('today');
      } finally {
        setDownloading(undefined);
      }
    });
  }

  const title = page === 'library' ? 'Library' : page === 'progress' ? 'Progress' : page === 'settings' ? 'Settings' : 'Today';
  return <div className="app-shell">
    <a className="skip-link" href="#main-content" onClick={(event) => {
      event.preventDefault();
      workspace.current?.focus();
    }}>Skip to content</a>
    <header className="topbar"><div className="topbar-inner">
      <a className="brand" href="#today" aria-label="LusoLex home">
        <img className="brand-symbol" src={brandSymbol} width={38} height={38} alt="" />
        <span>LusoLex</span>
      </a>
      <nav className="main-nav" aria-label="Main navigation">
        {pages.map(({ id, icon: Icon, label }) => <a href={`#${id}`} key={id}
          className={page === id || (id === 'today' && page === 'study') ? 'active-link' : undefined}
          aria-current={page === id ? 'page' : undefined}><Icon size={17} aria-hidden="true" /> <span>{label}</span></a>)}
      </nav>
      {!online && <span className="offline-indicator" role="status"><WifiOff size={17} aria-hidden="true" /> Offline</span>}
    </div></header>
    <main className="workspace" id="main-content" ref={workspace} tabIndex={-1}>
      <div className="page">
        {page !== 'study' && <header className={page === 'today' ? 'page-heading today-heading' : 'page-heading'}>
          <div><h1>{title}</h1>
            {page !== 'today' && <p>{page === 'library' ? 'Browse words, forms, and examples.'
                : page === 'progress' ? 'See what you’ve learned and what’s due.'
                  : 'Manage practice, collections, and local backups.'}</p>}
          </div>
          {page === 'today' && <p className="today-date">{dateLabel.format(now)}</p>}
        </header>}
        {fatal && <Blank icon={<CircleHelp size={24} />} title="Local storage is unavailable">{fatal}</Blank>}
        {!fatal && !snapshot && <p role="status" className="muted">Opening your library…</p>}
        {error && <div role="alert" className="message error"><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError('')}><X size={17} /></button></div>}
        {notice && <div role="status" className="message"><Check size={18} /><span>{notice}</span><button aria-label="Dismiss message" onClick={() => setNotice('')}><X size={17} /></button></div>}
        {snapshot && pack && page === 'today' && <Today pack={pack} snapshot={snapshot} now={now}
          busy={busy} audio={hasPracticeAudio} onLearn={learn} onLibrary={() => go('library')} />}
        {snapshot && pack && page === 'library' && <>
          {account && cloudSourceAuthoring && (creatingSource
            ? <SourceCreator account={account} busy={busy} perform={perform} onClose={() => setCreatingSource(false)}
              onSaved={async (created) => {
                await selectCloudCollection(database, created.id);
                setCreatingSource(false);
                setNotice(`${created.title} was saved to your account.`);
                cloud.syncNow();
              }} />
            : <button type="button" className="button secondary source-create-button" disabled={!online || busy}
              onClick={() => setCreatingSource(true)}>Create a pack</button>)}
          {snapshot.packs.length > 1 && <Collections packs={snapshot.packs} selected={pack.id} onSelect={selectCollection} />}
          {cloudAuth && <AvailablePacks account={Boolean(account)} online={online} state={cloud.catalogState}
            releases={cloud.catalog.filter((release) => !snapshot.packs.some((item) => item.id === release.collection_id))}
            busy={busy} downloading={downloading} onChoose={chooseOnlinePack} onRetry={cloud.syncNow} />}
          {pack.kind === 'source' && <SourceExplorer key={'source:' + pack.key} pack={pack} />}
          <Library key={pack.key} pack={pack} snapshot={snapshot} voices={voices} />
        </>}
        {snapshot && pack && page === 'progress' && <Progress pack={pack} snapshot={snapshot} now={now} />}
        {snapshot && pack && page === 'settings' && <Preferences key={JSON.stringify(snapshot.config)}
          snapshot={snapshot} busy={busy} perform={perform} notify={setNotice}
          select={(id) => account ? selectCloudCollection(database, id) : selectGuestCollection(id)}
          accountPanel={<CloudAccount {...cloud} account={account} busy={busy} migrated={Boolean(snapshot.cloudState?.migrated)}
            error={authError} perform={perform} onMigrate={async () => {
              await bringLocalProgress(database, collection);
              cloud.syncNow();
              setNotice('This device’s progress was added to your account.');
            }} />} />}
        {snapshot && page === 'study' && session && sessionPack && <SessionView key={`${session.sessionId}:${session.cursor}`}
          session={session} pack={sessionPack} voices={voices} busy={busy} perform={perform}
          onBack={() => go('today')} onFinish={() => { go('today'); setNotice('Session complete. Your progress is saved.'); }} />}
        {snapshot && page === 'study' && (!session || !sessionPack) && !busy && <Blank icon={<BookOpenText size={24} />} title="No session in progress">
          <a href="#today">Go to today’s practice</a>
        </Blank>}
      </div>
    </main>
  </div>;
}

function Today({ pack, snapshot, now, busy, audio, onLearn, onLibrary }: {
  pack: Pack; snapshot: StudySnapshot; now: Date; busy: boolean; audio: boolean;
  onLearn: (intent: 'learn' | 'review') => void; onLibrary: () => void;
}) {
  const plan = dailyPlan(pack, snapshot.introductions, snapshot.progress, snapshot.config, now, audio);
  const session = snapshot.session;
  const sessionPack = snapshot.releases.find(({ key }) => key === session?.packKey);
  const filmActive = pack.id === filmId;
  const next = plan.next[0];
  const due = plan.due.length;
  const ready = Boolean(due || next || session);
  const action = session ? 'Resume session' : due ? 'Start review' : next ? 'Start learning' : 'Open library';
  const label = pack.locale === 'pt-BR' ? 'Brazilian Portuguese' : 'European Portuguese';
  const packSize = `${number.format(pack.entries.length)} ${pack.entries.length === 1 ? 'entry' : 'entries'}`;
  const previewSize = pack.kind === 'preview' || pack.kind === 'source' ? `${number.format(plan.studyReady)} of ${number.format(pack.entries.length)} ready to study.` : undefined;
  return <>
    <section className={filmActive ? 'hero film-hero' : 'hero'} aria-labelledby="daily-practice">
      {filmActive && <div className="hero-cover"><img src={filmCover} alt="" width={768} height={768} /></div>}
      <div className="hero-copy">
        <p className="hero-kicker">{label} <span aria-hidden="true">·</span> {collectionKinds[pack.kind]}</p>
        <h2 id="daily-practice">{filmActive ? 'Cidade de Deus' : pack.title}</h2>
        <p>{session ? `Continue your saved session${sessionPack ? ` in ${sessionPack.title}` : ''}.`
          : !ready ? (plan.studyReady === 0 ? 'Cards are in preparation.' : 'You’re caught up in this collection.')
            : due ? `${number.format(due)} ${due === 1 ? 'review' : 'reviews'} due in this collection.`
              : previewSize ?? (filmActive ? `${packSize} from the film.` : `${packSize} for everyday conversation.`)}</p>
        <button type="button" className="button primary hero-button" disabled={busy}
          onClick={ready ? () => onLearn(due ? 'review' : 'learn') : onLibrary}>
          {action} <ArrowRight size={18} aria-hidden="true" />
        </button>
      </div>
      {!filmActive && next && !session && !due && <div className="hero-word">
        <span>Next word</span>
        <strong lang={next.locale}>{next.lemma}</strong>
        <small>{next.gloss}</small>
      </div>}
    </section>
    <section className="daily-plan" aria-labelledby="daily-plan-title">
      <div className="section-heading">
        <h2 id="daily-plan-title">Today’s plan</h2>
        <p className="muted small">{number.format(plan.learnedToday)} of {number.format(snapshot.config.dailyNew)} new words studied today</p>
      </div>
      {previewSize && (session || due > 0 || !ready) && <p className="muted small">{previewSize}</p>}
      <div className="plan-grid">
        <div className="panel plan-row">
          <span className="section-icon"><RotateCcw size={19} aria-hidden="true" /></span>
          <div><strong>Due for review</strong><small>Spaced repetition</small></div>
          <b>{number.format(due)}</b>
        </div>
        <div className="panel plan-row">
          <span className="section-icon warm-icon"><Plus size={19} aria-hidden="true" /></span>
          <div><strong>New words</strong><small>{due ? 'After reviews' : 'Available today'}</small></div>
          <b>{number.format(plan.next.length)}</b>
        </div>
      </div>
    </section>
  </>;
}

function Collections({ packs, selected, onSelect }: {
  packs: Pack[]; selected: string; onSelect: (id: string) => void;
}) {
  return <section className="collections" aria-labelledby="collection-title">
      <h2 id="collection-title">Collections</h2>
      <div className="collection-grid">
        {packs.map((pack) => {
          const film = pack.id === filmId;
          const Icon = film ? Clapperboard : BookOpenText;
          const active = pack.id === selected;
          return <button type="button" className="panel collection-card" key={pack.id}
            aria-pressed={active} onClick={() => onSelect(pack.id)}>
            <Icon size={18} aria-hidden="true" />
            <span><strong>{pack.title}</strong><small>{number.format(pack.entries.length)} entries · {pack.locale}</small></span>
            {active && <Check size={18} aria-hidden="true" />}
          </button>;
        })}
      </div>
    </section>;
}

function AvailablePacks({ account, online, state, releases, busy, downloading, onChoose, onRetry }: {
  account: boolean; online: boolean; state: 'loading' | 'ready' | 'unavailable'; releases: CatalogPack[];
  busy: boolean; downloading?: string; onChoose: (pack: CatalogPack) => void; onRetry: () => void;
}) {
  return <section className="collections" aria-labelledby="available-packs-title">
    <h2 id="available-packs-title">Available packs</h2>
    {!account ? <p className="muted small"><a href="#settings">Sign in</a> to see the packs available to your account.</p>
      : !online ? <p className="muted small">Connect to the internet to choose an online pack.</p>
        : state === 'loading' ? <p className="muted small" role="status">Checking for packs…</p>
          : state === 'unavailable' ? <div className="button-group">
            <p className="muted small">Online packs are temporarily unavailable.</p>
            <button type="button" className="button subtle compact" onClick={onRetry}>Try again</button>
          </div>
            : !releases.length && <p className="muted small">No additional packs are available to your account.</p>}
    {releases.length > 0 && <div className="collection-grid">
      {releases.map((release) => {
        const title = release.title ?? (release.collection_id === filmId ? 'Cidade de Deus' : release.collection_id.replace(/[-_]/g, ' '));
        const locale = release.locale === 'pt-BR' ? 'Brazilian Portuguese' : release.locale === 'pt-PT' ? 'European Portuguese' : undefined;
        const info = [locale, release.entry_count && `${number.format(release.entry_count)} entries`].filter(Boolean).join(' · ');
        return <button type="button" className="panel collection-card" key={release.pack_key}
          disabled={!online || busy} onClick={() => onChoose(release)}>
          <CloudDownload size={18} aria-hidden="true" />
          <span><strong>{title}</strong>{info && <small>{info}</small>}</span>
          <small>{downloading === release.pack_key ? 'Downloading…' : 'Choose pack'}</small>
        </button>;
      })}
    </div>}
  </section>;
}

function Metric({ icon, label, value, detail }: { icon: ReactNode; label: string; value: string; detail: string }) {
  return <section className="panel metric">
    <div className="metric-label"><span>{icon}</span>{label}</div><div className="metric-value">{value}</div><span className="muted small">{detail}</span>
  </section>;
}

function Library({ pack, snapshot, voices }: { pack: Pack; snapshot: StudySnapshot; voices: SpeechSynthesisVoice[] }) {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('frequency');
  const [register, setRegister] = useState('');
  const [active, setActive] = useState<Entry>();
  const activeRow = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const fold = (text: string) => text.toLocaleLowerCase('pt').normalize('NFD').replace(/\p{M}/gu, '');
  const phrase = fold(search.trim());
  const registers = [...new Set(pack.entries.map((entry) => entry.register))].sort();
  const film = ['draft', 'pilot', 'preview', 'complete'].includes(pack.kind);
  const filtered = pack.entries.filter((entry) => (!register || entry.register === register)
    && (!phrase || [entry.lemma, entry.gloss, entry.comparison?.lemma ?? '', ...entry.forms].some((text) => fold(text).includes(phrase))));
  filtered.sort((a, b) => {
    if (sort === 'chronological') return (a.first_ms ?? Infinity) - (b.first_ms ?? Infinity) || a.id.localeCompare(b.id);
    if (sort === 'alphabetical') return a.lemma.localeCompare(b.lemma, 'pt') || a.id.localeCompare(b.id);
    return film || pack.kind === 'source' ? (b.frequency ?? 0) - (a.frequency ?? 0) || a.id.localeCompare(b.id) : 0;
  });
  const [limit, setLimit] = useState(60);

  return <>
    {pack.kind === 'draft' && <div className="message"><BookOpenText size={18} />
      <span>Draft film vocabulary. Counts reflect reviewed occurrences. Pronunciation and media are pending.</span>
    </div>}
    {pack.kind === 'preview' && <div className="message"><BookOpenText size={18} />
      <span>All film vocabulary is available to browse. Ready cards appear in study and review.</span>
    </div>}
    <div className="library-toolbar">
      <label className="search-field"><Search size={20} /><span className="sr-only">Search words</span>
        <input ref={searchInput} placeholder="Search words or meanings" value={search}
          onChange={(event) => { setSearch(event.target.value); setLimit(60); }} /></label>
      <label className="select-shell"><ListFilter size={17} /><span className="sr-only">Sort order</span>
        <select value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="frequency">{!film && pack.kind !== 'source' ? 'Collection order' : pack.kind === 'draft' ? 'Reviewed frequency' : 'Frequency'}</option>
          {film && <option value="chronological">{pack.kind === 'draft' ? 'First reviewed appearance' : 'First appearance'}</option>}
          <option value="alphabetical">Alphabetical</option>
        </select><ChevronDown size={16} className="select-chevron" /></label>
      {registers.length > 1 && <label className="select-shell"><span className="sr-only">Register</span>
        <select value={register} onChange={(event) => { setRegister(event.target.value); setLimit(60); }}>
          <option value="">All registers</option>
          {registers.map((value) => <option key={value}>{value}</option>)}
        </select><ChevronDown size={16} className="select-chevron" /></label>}
    </div>
    <div className="library-caption"><strong>{pack.title}</strong><span>{number.format(filtered.length)} {filtered.length === 1 ? 'word' : 'words'}</span></div>
    <div className={active ? 'library-grid with-detail' : 'library-grid'}>
      <div className="panel word-list">
        {filtered.slice(0, limit).map((entry) => <button key={entry.id} className={active?.id === entry.id ? 'word-row active-word' : 'word-row'}
          type="button" onClick={(event) => {
            activeRow.current = event.currentTarget;
            setActive(entry);
          }} aria-pressed={active?.id === entry.id}>
          <span><strong lang={entry.locale}>{entry.lemma}</strong><small>{entry.gloss}</small></span>
          <span className="word-pos">{entry.pos}</span>
          {typeof entry.frequency === 'number' && <span className="muted small">{entry.frequency}×</span>}
        </button>)}
        {!filtered.length && <p className="list-empty">No words match your filters.</p>}
        {filtered.length > limit && <button className="button secondary compact show-more" onClick={() => setLimit(limit + 60)}>Show more words</button>}
      </div>
      {active && <WordDetail key={active.id} entry={active} demo={pack.kind === 'practice'} voices={voices}
        studyReady={pack.kind === 'preview' || pack.kind === 'source' ? isStudyReady(active, pack) : undefined}
        hideTiming={snapshot.config.spoilers || pack.kind === 'draft'} onClose={() => {
          setActive(undefined);
          (activeRow.current?.isConnected ? activeRow.current : searchInput.current)?.focus();
        }} />}
    </div>
  </>;
}

function WordDetail({ entry, demo, voices, hideTiming, studyReady, onClose }: {
  entry: Entry; demo: boolean; voices: SpeechSynthesisVoice[]; hideTiming: boolean; studyReady?: boolean; onClose: () => void;
}) {
  const [comparison, setComparison] = useState(false);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const selected = comparison ? entry.comparison : undefined;
  const locale = selected ? 'pt-PT' : entry.locale;
  const pronunciation = selected ? selected.pronunciation : entry.pronunciation;
  const example = selected?.example ?? entry.example;
  const voice = demo ? localeVoice(voices, locale) : undefined;
  useEffect(() => { detailTitle.current?.focus(); }, []);
  return <article className="panel word-detail">
    <button className="icon-button word-close" onClick={onClose} aria-label="Close word details"><X size={19} /></button>
    <div className="word-detail-tags"><span>{locale}</span><span>{entry.register}</span>
      {studyReady !== undefined && <span>{studyReady ? 'Ready to study' : 'In preparation'}</span>}</div>
    <h2 ref={detailTitle} tabIndex={-1} lang={locale}>{selected?.lemma ?? entry.lemma}</h2><p>{entry.gloss}</p>
    {pronunciation && <p className="ipa">{pronunciation.ipa}</p>}
    {entry.media.image && <AssetImage id={entry.media.image} label={entry.gloss} />}
    {entry.comparison && <button type="button" className="button secondary compact" aria-pressed={comparison}
      onClick={() => setComparison(!comparison)}>{comparison ? 'Brazilian Portuguese' : 'European Portuguese'}</button>}
    {entry.usage_note && <p className="muted">{entry.usage_note}</p>}
    {selected?.note && <p className="muted">{selected.note}</p>}
    {example && <div className="example-box"><p lang={locale}>{example.sentence}</p><span>{example.translation}</span></div>}
    <div className="word-audio" key={locale}>
      <AudioButton id={selected ? selected.word_audio : entry.media.word_audio}
        text={selected?.lemma ?? entry.lemma} label="Word" voice={voice} />
      {example && <AudioButton id={selected ? selected.example_audio : entry.media.example_audio}
        text={example.sentence} label="Example" voice={voice} />}
    </div>
    {entry.forms.length > 1 && <p className="forms"><b>Observed forms</b><span lang={entry.locale}>{entry.forms.join(', ')}</span></p>}
    {!hideTiming && typeof entry.first_ms === 'number' && <p className="muted">First appearance at {timestamp(entry.first_ms)}</p>}
  </article>;
}

function Progress({ pack, snapshot, now }: { pack: Pack; snapshot: StudySnapshot; now: Date }) {
  const result = coverage(pack, snapshot.progress, now);
  const ids = new Set(pack.entries.map((entry) => entry.id));
  const learned = snapshot.introductions.filter((intro) => ids.has(intro.entryId)).length;
  const zone = snapshot.config.timezone;
  const today = dayKey(now, zone);
  const reviews = snapshot.reviews.filter((review) => ids.has(review.entryId));
  const todayReviews = reviews.filter((review) => dayKey(new Date(review.at), zone) === today).length;
  const skills = [...new Set(reviews.map(({ skill }) => skill))];
  const skillGroups = [
    { title: pack.locale === 'pt-BR' ? 'Brazilian Portuguese recognition' : 'European Portuguese recognition',
      skills: skills.filter((skill) => skill !== 'production') },
    { title: 'European Portuguese production', skills: skills.filter((skill) => skill === 'production') },
  ].filter((group) => group.skills.length);
  return <>
    <div className="metrics">
      <Metric icon={<BookOpenText size={20} />} label="Words introduced" value={number.format(learned)} detail={pack.title} />
      <Metric icon={<Timer size={20} />} label="Answers today" value={number.format(todayReviews)} detail="All practice modes" />
      {pack.kind === 'course'
        ? <Metric icon={<ChartNoAxesCombined size={20} />} label="Course progress" value={percent.format(learned / pack.entries.length)}
          detail={`${learned} of ${pack.entries.length} entries introduced`} />
        : pack.kind === 'source' ? <Metric icon={<BookOpenText size={20} />} label="Ready to study"
          value={number.format(pack.entries.filter((entry) => isStudyReady(entry, pack)).length)}
          detail={`${number.format(pack.entries.length)} selected meanings`} />
        : <Metric icon={<ChartNoAxesCombined size={20} />} label="Subtitle coverage" value={result.fraction === null ? '—' : percent.format(result.fraction)}
          detail={result.fraction === null ? 'Requires film occurrence data' : `${result.familiar} of ${result.total} eligible tokens`} />}
    </div>
    <div className="progress-grid">
      <section className="panel section-panel"><h2>Accuracy by skill</h2>
        {skillGroups.length ? skillGroups.map((group) => <section key={group.title} className="skill-group">
          <h3>{group.title}</h3>
          {group.skills.map((skill) => {
            const answers = reviews.filter((review) => review.skill === skill);
            const accuracy = answers.filter(({ result }) => result === 'correct').length / answers.length;
            return <div className="stat-line" key={skill}>
              <div><span>{skillLabels[skill]}</span><b>{percent.format(accuracy)}</b></div>
              <progress value={accuracy} max={1} aria-label={`Accuracy for ${skillLabels[skill]}`} />
              <small>{answers.length} {answers.length === 1 ? 'answer' : 'answers'}</small>
            </div>;
          })}
        </section>) : <p className="muted">Complete a practice session to see your results here.</p>}
      </section>
      {pack.kind !== 'course' && pack.kind !== 'source' && <section className="panel section-panel"><h2>Coverage by film segment</h2>
        {!result.total ? <p className="muted">Coverage will appear when you install a pack with verified film occurrences.</p> : <>
          <p className="muted">A word counts toward coverage after a successful delayed meaning review and an estimated recall of at least 90%.</p>
          {!snapshot.config.spoilers && [...result.segments].sort(([a], [b]) => a - b).map(([time, segment]) => <div className="stat-line" key={time}>
            <div><span>{timestamp(time)}–{timestamp(time + 300_000)}</span><b>{percent.format(segment.mastered / segment.total)}</b></div>
            <progress value={segment.mastered} max={segment.total} aria-label={`Coverage at ${timestamp(time)}`} />
          </div>)}
        </>}
      </section>}
    </div>
  </>;
}

function Preferences({ snapshot, busy, perform, notify, select, accountPanel }: {
  snapshot: StudySnapshot; busy: boolean; perform: Perform; notify: (message: string) => void; select: (id: string) => void | Promise<void>; accountPanel: ReactNode;
}) {
  const database = useStudyDatabase();
  const [form, setForm] = useState(snapshot.config);
  const [preview, setPreview] = useState<Backup>();
  const [restoreSettings, setRestoreSettings] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const backupRef = useRef<HTMLInputElement>(null);

  function save(event: FormEvent) {
    event.preventDefault();
    perform(async () => { await updateSettings(settingsSchema.parse(form), database); notify('Practice preferences saved.'); });
  }

  function onImport(file?: File) {
    if (!file) return;
    perform(async () => {
      const staged = await verifyPackFile(file);
      const installed = await installPack(staged.pack, staged.assets, database);
      await select(staged.pack.id);
      notify(installed ? `${staged.pack.title} is available offline.` : 'This pack version is already installed.');
    });
  }

  function onPreview(file?: File) {
    if (!file) return;
    setPreview(undefined);
    perform(async () => {
      if (file.size > 64 * 1024 * 1024) throw new Error('Backup exceeds the supported size');
      setPreview(previewBackup(JSON.parse(await file.text())));
    });
  }

  return <div className="settings-grid">
    {accountPanel}
    <section className="panel section-panel">
      <div className="section-icon"><Settings2 size={22} /></div><h2>Practice preferences</h2>
      <form className="preferences-form" onSubmit={save}>
        <label className="input-label">New words per day
          <input required type="number" min={0} max={60} value={form.dailyNew}
            onChange={(event) => setForm({ ...form, dailyNew: event.currentTarget.valueAsNumber })} />
        </label>
        <label className="input-label">Target retention
          <input required type="number" min={70} max={99} step={1} value={Math.round(form.retention * 100)}
            onChange={(event) => setForm({ ...form, retention: event.currentTarget.valueAsNumber / 100 })} />
        </label>
        <label className="input-label">Time zone
          <input required value={form.timezone} onChange={(event) => setForm({ ...form, timezone: event.target.value })} />
        </label>
        <label className="checkbox"><input type="checkbox" checked={form.spoilers}
          onChange={(event) => setForm({ ...form, spoilers: event.target.checked })} /> Hide film timestamps and segment coverage</label>
        <button type="submit" className="button primary" disabled={busy}>Save preferences</button>
      </form>
    </section>
    <section className="panel section-panel" id="packs">
      <div className="section-icon"><CloudDownload size={22} /></div><h2>Collection packs</h2>
      <p className="muted">Import a LusoLex pack to make its vocabulary and media available offline.</p>
      {['127.0.0.1', 'localhost'].includes(location.hostname) && <p><a href="/media-today/">Daily media workbench</a></p>}
      <input type="file" accept=".json,application/json" ref={importRef} className="sr-only" tabIndex={-1}
        aria-label="Select a collection pack" onChange={(event) => { onImport(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
      <button className="button secondary" onClick={() => importRef.current?.click()} disabled={busy}><FolderInput size={19} /> Import pack</button>
      <div className="installed-packs">
        {snapshot.releases.map((release) => {
          const active = snapshot.packs.some((pack) => pack.key === release.key);
          return <div className="release-row" key={release.key}>
            <div><strong>{release.title}</strong><small>{release.kind === 'practice' ? collectionKinds.practice : `${collectionKinds[release.kind]} · v${release.version}`}</small></div>
            {active ? <span className="installed-status"><Check size={16} /> Active</span>
              : <button className="button secondary compact" disabled={busy} onClick={() => perform(async () => {
                await activatePack(release.key, database); await select(release.id); notify(`Activated version ${release.version}.`);
              })}>Use release</button>}
          </div>;
        })}
      </div>
    </section>
    <section className="panel section-panel">
      <div className="section-icon"><DatabaseBackup size={22} /></div><h2>Backup and restore</h2>
      <p className="muted">Save your review history and preferences. Keep collection packs separately for reinstalling media.</p>
      <div className="button-group">
        <button className="button secondary" disabled={busy} onClick={() => perform(async () => {
          downloadJson(await makeBackup(database), `lusolex-backup-${new Date().toISOString().slice(0, 10)}.json`);
        })}>Export backup</button>
        <button className="button secondary" disabled={busy} onClick={() => backupRef.current?.click()}>Preview restore</button>
      </div>
      <input type="file" accept=".json,application/json" ref={backupRef} className="sr-only" tabIndex={-1}
        aria-label="Select a backup" onChange={(event) => { onPreview(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
      {preview && <div className="restore-preview">
        <h3>Backup contents</h3><p>{preview.reviews.length} reviews · {preview.introductions.length} introduced words</p>
        {preview.releases.some((key) => !snapshot.releases.some((pack) => pack.key === key))
          && <p className="muted">Some collections need to be reinstalled to use the restored progress.</p>}
        <label className="checkbox"><input type="checkbox" checked={restoreSettings}
          onChange={(event) => setRestoreSettings(event.target.checked)} /> Restore practice preferences too</label>
        <div className="button-group">
          <button className="button primary compact" disabled={busy} onClick={() => perform(async () => {
            const count = await restoreBackup(preview, restoreSettings, database); setPreview(undefined);
            notify(count ? `Restored ${count} review ${count === 1 ? 'event' : 'events'}.` : 'Backup merged. No additional review events.');
          })}>Merge backup</button>
          <button className="button subtle compact" onClick={() => setPreview(undefined)}>Cancel</button>
        </div>
      </div>}
      {snapshot.session && <div className="restore-preview">
        {confirmEnd ? <>
          <p>End the current session? Saved answers will remain in your history.</p>
          <div className="button-group">
            <button type="button" className="button secondary compact" disabled={busy} onClick={() => perform(async () => {
              await endSession(snapshot.session!.sessionId, database); setConfirmEnd(false); notify('Session ended.');
            })}>End session</button>
            <button type="button" className="button subtle compact" onClick={() => setConfirmEnd(false)}>Cancel</button>
          </div>
        </> : <button className="button subtle compact" onClick={() => setConfirmEnd(true)}>End current session</button>}
      </div>}
    </section>
  </div>;
}
