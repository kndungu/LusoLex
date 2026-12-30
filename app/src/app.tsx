import { lazy, Suspense } from 'react';
import {prepareHistory} from './history-index';
import { CourseListening } from './course-listening';
import { listenEnabled, songPack } from './listen/model';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { liveQuery } from 'dexie';
import type { Session as AuthSession } from '@supabase/supabase-js';
import { bringLocalProgress, CloudAccount, useCloudSession, useCloudSync } from './cloud-account';
import { cloudAuth, cloudSourceAuthoring, installCloudPack, loadSharedLexicon, saveSourcePack, type CatalogPack } from './cloud';
import { isCuratedSource, refreshSourceSelection } from './source-pack';
import { ListeningProvider } from './listening';
import { StudyDatabaseContext, useStudyDatabase } from './study-database-context';
import brandSymbol from '../../reference/lusolex-icon-library-v1.0.0/masters/symbol-gradient.svg?no-inline';
import beachCover from '../../pilot-media/illustrations/cdd-br-praia-v1.webp?no-inline';
import filmCover from '../../pilot-media/illustrations/cdd-br-fotografo-v1.webp?no-inline';
import {
  Play, AudioLines, ArrowRight, BookOpenText, Focus, Headphones, ChartNoAxesCombined, Check, ChevronDown,
  CircleHelp, Clapperboard, CloudDownload, DatabaseBackup, FolderInput, LayoutGrid, LibraryBig,
  ListFilter, Search, Settings2, WifiOff, X,
} from 'lucide-react';
import { activatePack, db, endSession, initialize, installPack, readStudy, recordSentenceCompletion, restoreReviewWord, selectCloudCollection, startMixedReview, startSession, StudyDatabase, updateSettings, type StudySnapshot } from './db';
import { makeBackup, previewBackup, restoreBackup, settingsSchema, type Backup } from './backup';
import { AssetImage, AudioButton, localeVoice, useVoices } from './media';
import { syncPackCatalog } from './pack-catalog';
import { availableCourses,useCourseFeed,newer,downloadCourse } from './course-library';
import { starter } from './public-courses';
import { verifyPackFile, type Entry, type Pack } from './pack';
import { GoalCelebration, useGoalCelebration } from './goal-celebration';
import { UpdateNotice } from './update-notice';
import { prepareMedia, installResources, useOfflineMedia } from './offline-media';
import { MaintenancePanel, type MaintenanceAction } from './maintenance-panel';
import { accountDatabaseName, fetchAccountEpoch, rememberEpoch, storedEpoch, removeDeviceData, resetAccount, refreshApp, ensureOnline, type AccountSession } from './maintenance';
import { BufferPanel } from './buffer-panel';
import { studyBuffer } from './study-buffer';
import { publishProductionPriority, reconcileDownloadedSessions } from './db';
import { TodayActivity } from './study-activity';
import { activatePendingGoal, goalOn, nextDate } from './activity';
import { tuitionCases, inQueue, needsTuition, teachingProfile, tuitionGuidance } from './tuition';
import { recordTuition, startTuition } from './db';
import { DailyBars, Lifetime, PackBar } from './progress-bars';
import { vocabularyProgress } from './progress-summary';
import type { Vocabulary } from './progress-model';
import { PackCrest } from './pack-cover';
import { SessionView } from './session';
import { dailyPlan, dayKey, globalDailyPlan, imageForEntry, isStudyReady, mixedReviewId, type Skill } from './study';
import { TodayPlanCards } from './today-plan-cards';

const StoragePanel = lazy(() => import('./storage-panel').then(m => ({ default: m.StoragePanel })));
const ListenPlayer = lazy(() => import('./listen/ListenPlayer').then(m => ({ default: m.ListenPlayer })));
const ListenDemo = lazy(() => import('./listen/ListenPlayer').then(m => ({ default: m.ListenDemo })));
const SourceCreator = lazy(() => import('./source-authoring').then(m => ({ default: m.SourceCreator })));
const SourceExplorer = lazy(() => import('./source-authoring').then(m => ({ default: m.SourceExplorer })));
const ProgressPage = lazy(() => import('./progress-page').then(m => ({ default: m.ProgressPage })));
const DeepDive = lazy(() => import('./deep-dive').then(m => ({ default: m.DeepDive })));
const TuitionProgress = lazy(() => import('./deep-dive').then(m => ({ default: m.TuitionProgress })));
const SentencePractice = lazy(() => import('./sentence-practice').then(m => ({ default: m.SentencePractice })));

const pages = [
  { id: 'today', label: 'Today', icon: LayoutGrid },
  { id: 'practice', label: 'Practice', icon: BookOpenText },
  { id: 'listen', label: 'Listen', icon: AudioLines },
  { id: 'library', label: 'Library', icon: LibraryBig },
  { id: 'progress', label: 'Progress', icon: ChartNoAxesCombined },
  { id: 'settings', label: 'Settings', icon: Settings2 },
] as const;
type Page = typeof pages[number]['id'] | 'study' | 'tuition';
type Perform = (action: () => Promise<void>) => void;
const number = new Intl.NumberFormat('en');
const dateLabel = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' });
const filmId = 'cidade-de-deus-2002';
const selectedCollectionKey = 'lusolex.collection.selected';
const collectionKinds: Record<Pack['kind'], string> = {
  practice: 'Sample practice', course: 'Vocabulary course', draft: 'Text draft', pilot: 'Media pilot',
  preview: 'Full-film preview', complete: 'Film collection', source: 'Personal pack',
};

function currentRoute(): { page: Page; studyCollection?: string } {
  const value = location.hash.slice(1);
  const study = /^study(?:\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99}))?$/.exec(value);
  if (study) return { page: 'study', studyCollection: study[1] };
  const listen = /^listen\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})$/.exec(value);
  if (listen) return { page: 'listen', studyCollection: listen[1] };
  if (value === 'tuition') return { page: 'tuition' };
  return { page: pages.find(({ id }) => id === value && (id !== 'listen' || listenEnabled))?.id ?? 'today' };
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
  const [epochState, setEpochState] = useState<{id:string;epoch:number;ready:boolean}>();
  const [maintaining,setMaintaining] = useState(false);
  const [maintenanceError,setMaintenanceError] = useState('');
  const epoch = userId && epochState?.id === userId ? epochState.epoch : userId ? storedEpoch(userId) : 0;
  const scopedAccount = useMemo(() => session ? {...session, lusolexEpoch:epoch} : undefined,[session,epoch]);
  const database = useMemo(() => userId ? new StudyDatabase(accountDatabaseName(userId,epoch),userId) : db,[userId,epoch]);
  useEffect(()=>{
    if(!session || !userId || maintaining) return;
    const controller=new AbortController();
    async function check(){
      if(controller.signal.aborted)return;
      if(!navigator.onLine){setEpochState({id:userId!,epoch:storedEpoch(userId!),ready:false});return;}
      try{
        const remote=await fetchAccountEpoch(session!,controller.signal);
        if(controller.signal.aborted)return;
        const previous=storedEpoch(userId!);
        if(remote<previous)throw new Error('Account version is stale.');
        rememberEpoch(userId!,remote);
        setEpochState({id:userId!,epoch:remote,ready:true});
        if(remote!==previous) {
          database.close();
          void removeDeviceData(userId!,remote).catch(()=>{});
        }
      }catch{
        if(!controller.signal.aborted)setEpochState(old=>old && old.id===userId?{...old,ready:false}:{id:userId!,epoch:storedEpoch(userId!),ready:false});
      }
    }
    void check();
    const interval=window.setInterval(()=>{if(!document.hidden)void check();},60000);
    window.addEventListener('online',check);
    window.addEventListener('focus',check);
    return ()=>{controller.abort();window.clearInterval(interval);window.removeEventListener('online',check);window.removeEventListener('focus',check);};
  },[userId,session?.access_token,maintaining,database]);
  async function maintain(action:MaintenanceAction){
    setMaintenanceError('');
    if(action==='refresh') {try{await refreshApp();}catch(e){setMaintenanceError(String(e));}return;}
    if(action==='device') {try {await ensureOnline();} catch(e) {setMaintenanceError(String(e));return;}}
    setMaintaining(true);
    // Let the workspace unmount and stop its sync subscriptions before deleting IndexedDB.
    await new Promise(resolve=>setTimeout(resolve,80));
    try{
      database.close();
      if(action==='device') {await removeDeviceData();await refreshApp(true);}
      else if(scopedAccount){
        const next=await resetAccount(scopedAccount,'RESET ACCOUNT');
        await removeDeviceData(scopedAccount.user.id,next);
        location.reload();
      }
    }catch(e){setMaintenanceError(e instanceof Error?e.message:String(e));setMaintaining(false);}
  }
  if (session === undefined) return null;
  if(maintaining)return <main className="launch-screen"><div className="launch-content"><h1>LusoLex</h1><p role="status">Applying maintenance…</p></div></main>;
  return <StudyDatabaseContext.Provider value={database}>
    <StudyWorkspace key={database.name} account={scopedAccount} authError={error}
      maintain={maintain} maintenanceError={maintenanceError} resetAvailable={Boolean(userId && epochState?.id===userId && epochState.ready)}/>
  </StudyDatabaseContext.Provider>;
}

function StudyWorkspace({ account, authError, maintain, maintenanceError, resetAvailable }: {
  account?: AccountSession; authError: string; maintain:(action:MaintenanceAction)=>Promise<void>; maintenanceError:string; resetAvailable:boolean;
}) {
  const database = useStudyDatabase();
  const { achievement, celebrateReview, dismiss } = useGoalCelebration(database);
  const [snapshot, setSnapshot] = useState<StudySnapshot>();
  const [fatal, setFatal] = useState('');
  const [{ page, studyCollection }, setRoute] = useState(currentRoute);
  const [collection, setCollection] = useState<string | null>(() => {
    try { return localStorage.getItem(selectedCollectionKey); } catch { return null; }
  });
  const courses=useCourseFeed(database);
  const [installing,setInstalling]=useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const workspace = useRef<HTMLElement>(null);
  const [now, setNow] = useState(() => new Date());
  const voices = useVoices();
  const online = useOnline();
  const cloud = useCloudSync(database, snapshot ? account : undefined, courses.map(item=>item.id+item.version).join("|"));
  const [downloading, setDownloading] = useState<string>();
  const [creatingSource, setCreatingSource] = useState(false);
  const [studyOffer, setStudyOffer] = useState<Pack>();
  const [browsing, setBrowsing] = useState<string>();

  useEffect(() => {
    let disposed = false;
    let subscription: { unsubscribe: () => void } | undefined;
    const onError = (problem: unknown) => {
      if (!disposed) setFatal(problem instanceof Error ? problem.message : String(problem));
    };
    void initialize(database).then(async () => {
      if (disposed) return;
      if (!await database.packs.get(starter.key)) {
        await installPack(starter,[],database);
      }
      if (disposed) return;
      if (!database.account && import.meta.env.BASE_URL==='/' && navigator.onLine) {
        void syncPackCatalog(database).then(result=>{
          if (!disposed && result?.defaultCollection && !localStorage.getItem(selectedCollectionKey)) setCollection(result.defaultCollection);
        }).catch(()=>{ /* The local pilot is optional. */ });
      }
      await prepareHistory(database,()=>disposed);
      if(disposed) return;
      let rebuilding=false;
      subscription = liveQuery(async () => {
        // Keep the last consistent snapshot visible during a timezone reindex.
        const state=await database.historyState.get('history');
        if(!state?.ready)return undefined;
        return readStudy(database,true);
      }).subscribe({
        next: (value) => {
          if(disposed)return;
          if(value)setSnapshot(value);
          if(!value?.history && !rebuilding){
            rebuilding=true;
            void prepareHistory(database,()=>disposed).catch(onError).finally(()=>{rebuilding=false;});
          }
        },
        error: onError,
      });
    }).catch(onError);
    const onHash = () => { setRoute(currentRoute()); window.scrollTo(0, 0); };
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    window.addEventListener('hashchange', onHash);
    return () => {
      disposed = true;
      subscription?.unsubscribe();
      window.removeEventListener('hashchange', onHash);
      clearInterval(timer);
    };
  }, [database]);

  function go(destination: Page, target?: string) {
    location.hash = (destination === 'study' || destination === 'listen') && target ? `${destination}/${target}` : destination;
    setRoute(currentRoute());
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
    setStudyOffer(undefined);
    setBusy(true);
    void action().then(() => setNow(new Date())).catch((problem: unknown) => {
      setError(problem instanceof Error ? problem.message : String(problem));
    }).finally(() => { running.current = false; setBusy(false); });
  };


  const selected = account ? snapshot?.cloudState?.selection : collection;
  const selectedPack = snapshot?.packs.find((candidate) => candidate.id === selected);
  const selectionUnavailable = Boolean(account && selected && !selectedPack);
  const pack = selectedPack
    ?? snapshot?.packs.find((candidate) => !account && candidate.id === starter.id)
    ?? snapshot?.packs.find((candidate) => candidate.id === filmId && ['pilot', 'preview', 'complete'].includes(candidate.kind))
    ?? snapshot?.packs.find(candidate => candidate.id === starter.id)
    ?? snapshot?.packs[0];
  const focus = selectionUnavailable ? undefined : pack;

  const buffer = useMemo(() => snapshot ? studyBuffer(snapshot, focus, now) : undefined, [snapshot, focus, now]);
  useEffect(() => {
    if (buffer && account && cloud.hydrated) void publishProductionPriority(database, buffer).catch(() => { /* The next snapshot retries; syncing uses the existing outbox. */ });
  }, [database, account, cloud.hydrated, buffer]);
  const [listenQuery, setListenQuery] = useState<string>();
  const [songCollections, setSongCollections] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live=true;
    if(snapshot && listenEnabled) void Promise.all(snapshot.packs.filter(item=>item.kind==='source').map(async item=>songPack(item,await database.sourceMaps.get(item.key))?item.id:undefined)).then(ids=>{if(live)setSongCollections(new Set(ids.filter((id):id is string=>Boolean(id))));});
    return()=>{live=false;};
  },[snapshot,database]);
  const [fromListen,setFromListen] = useState(false);
  const songs = listenEnabled ? (snapshot?.packs ?? []).filter(p => songCollections.has(p.id))
    .sort((a,b) => Number(b.id === focus?.id) - Number(a.id === focus?.id) || a.title.localeCompare(b.title)) : [];
  function playCollection(id: string) {
    setFromListen(page === 'listen');
    setListenQuery(undefined);
    go('listen',id);
  }
  const listenPack = snapshot?.packs.find(item=>item.id===studyCollection);
  const libraryPack = snapshot?.packs.find((candidate) => candidate.id === browsing) ?? focus;
  const session = snapshot?.sessions.find(({ id }) => id === (studyCollection ?? (selectionUnavailable ? selected : pack?.id)))
    ?? (!studyCollection ? snapshot?.sessions.find(({ id }) => id === mixedReviewId) : undefined);
  const sessionPack = snapshot?.releases.find((candidate) => candidate.key === (session?.prompts[session.cursor]?.packKey ?? session?.packKey));
  const performReview: Perform = (action) => perform(() => celebrateReview(action));
  const sessionEntry = sessionPack?.entries.find(entry => entry.id === session?.prompts[session.cursor]?.entryId);
  const sessionReady = Boolean(sessionPack && sessionEntry && isStudyReady(sessionEntry,sessionPack));
  useEffect(() => {
    if (page === 'study' && session && sessionPack && !sessionReady) void reconcileDownloadedSessions(database).catch(() => setError('The study session could not be refreshed.'));
  }, [database, page, session, sessionPack, sessionReady]);
  const practiceAudio = Boolean(localeVoice(voices, 'pt-BR'));
  const showVocabulary = page === 'today' || page === 'library';
  const vocabulary = useMemo(() => snapshot && showVocabulary ? vocabularyProgress(snapshot, now, practiceAudio) : undefined,
    [snapshot, now, practiceAudio, showVocabulary]);
  const tuition = useMemo(() => snapshot ? tuitionCases(snapshot, now, practiceAudio) : [], [snapshot, now, practiceAudio]);
  const saved = tuition.filter(inQueue).sort((a,b) => a.startedAt.localeCompare(b.startedAt));
  useOfflineMedia(snapshot,focus,database.name,saved.map(item=>item.entry.id).join(','));
  const roundKey = 'lusolex.manual-round:' + database.name;
  const [batch, setBatch] = useState<string[]>(() => {
    try {
      const keys = JSON.parse(sessionStorage.getItem(roundKey) ?? '[]');
      if (page === 'tuition' && Array.isArray(keys)) return keys.filter(key => typeof key === 'string').slice(0,5);
    } catch { /* Rebuild from the saved queue. */ }
    return [];
  });
  const [roundIndex, setRoundIndex] = useState(() => {
    try { return batch.length ? Number(sessionStorage.getItem(roundKey + ':index')) || 0 : 0; }
    catch { return 0; }
  });
  useEffect(() => {
    if (page !== 'tuition' || !batch.length) return;
    try {
      sessionStorage.setItem(roundKey, JSON.stringify(batch));
      sessionStorage.setItem(roundKey + ':index', String(roundIndex));
    } catch { /* Lesson steps are still persisted in IndexedDB. */ }
  }, [batch, roundIndex, roundKey, page]);
  const round = batch.length ? batch : saved.slice(0,5).map(item => item.key);
  const currentRound = round.flatMap(key => tuition.filter(item => item.key === key));
  const visibleTuition = page === 'tuition' ? currentRound.find(item => item.key === round[roundIndex]) ?? currentRound.find(needsTuition) : undefined;
  const roundComplete = currentRound.length > 1 && currentRound.every(item => !needsTuition(item));
  const [pendingAction,setPendingAction] = useState<(() => void)>();
  const promptRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (pendingAction) promptRef.current?.showModal();
    else promptRef.current?.close();
  }, [pendingAction]);
  const prompted = useRef('');
  function recommend(action: () => void) {
    if (saved.length < 5 || !snapshot || page === 'study' || page === 'tuition') return false;
    const day = dayKey(new Date(),snapshot.config.timezone);
    const key = 'lusolex.dive-reminder:' + database.name;
    if (prompted.current === day) return false;
    try {
      if (localStorage.getItem(key) === day) return false;
      localStorage.setItem(key,day);
    } catch { /* Per-session fallback */ }
    prompted.current = day;
    setPendingAction(() => action);
    return true;
  }
  const feedback = session?.feedback;
  const feedbackEntry = feedback && sessionPack?.entries.find(entry => entry.id === feedback.entryId);
  const priorFailure = feedback && snapshot?.reviews.filter(review => review.entryId === feedback.entryId && review.skill === feedback.skill && !review.selfAssessed).sort((a,b) => a.at.localeCompare(b.at)).at(-1);
  const hint = feedbackEntry && feedback?.result !== 'correct' && priorFailure && priorFailure.result !== 'correct'
    ? tuitionGuidance(feedbackEntry, feedback.skill, snapshot!.history?.words.find(w=>w.entryId===feedback.entryId)?.failures.get(feedback.skill) ?? snapshot!.reviews.filter(review => review.entryId === feedback.entryId && review.skill === feedback.skill && review.result !== 'correct').length).text : undefined;
  function openTuition(key?: string) {
    setBatch(key ? [key] : saved.slice(0,5).map(item => item.key));
    setRoundIndex(0);
    go('tuition');
  }
  function nextInRound() {
    for (let offset = 1; offset <= round.length; offset++) {
      const index = (roundIndex + offset) % round.length;
      if (currentRound.some(item => item.key === round[index] && needsTuition(item))) {
        setRoundIndex(index);
        return;
      }
    }
    go('today');
  }
  function learn(intent: 'learn' | 'review', target = pack) {
    if (!target) return;
    if (recommend(() => learn(intent,target))) return;
    perform(async () => {
      if (intent === 'learn' && (target.id !== focus?.id || selectionUnavailable)) {
        if (account) await selectCloudCollection(database, target.id);
        else selectGuestCollection(target.id);
      }
      if (intent === 'review') { const slot = await startMixedReview(target.id, practiceAudio, new Date(), database); if (slot) go('study', slot); else setNotice('You’re caught up on reviews.'); return; }
      if (await startSession(target.key, intent, practiceAudio, new Date(), database)) go('study', target.id);
      else setNotice('There is nothing due in this collection.');
    });
  }

  function startDaily(intent: 'review' | 'learn' | 'daily', selectedSkills?: readonly Skill[]) {
    if (recommend(() => startDaily(intent,selectedSkills))) return;
    perform(async () => {
      const current = await readStudy(database,true);
      const target = current.packs.find(({ id }) => id === focus?.id);
      if (intent !== 'learn') {
        const review = await startMixedReview(target?.id, practiceAudio, new Date(), database, selectedSkills);
        if (review) { go('study', review); return; }
        if (intent === 'review') { setNotice('You’re caught up on reviews.'); return; }
      }
      if (target && await startSession(target.key, 'learn', practiceAudio, new Date(), database, true)) go('study', target.id);
      else setNotice('You’re caught up on today’s learning.');
    });
  }

  function continueElsewhere(candidate: Pack) {
    if (recommend(() => continueElsewhere(candidate))) return;
    perform(async () => {
      const current = await readStudy(database,true);
      const active = current.packs.find(item => item.id === focus?.id);
      const plan = globalDailyPlan(current.packs, active, current.introductions, current.progress, current.config, new Date(), practiceAudio);
      const paused = current.sessions.find(s => s.id === candidate.id && s.type === 'learn');
      if (paused) { go('study', candidate.id); return; }
      if (plan.next.length || plan.alternative?.pack.key !== candidate.key) {
        setNotice('Your daily plan changed. Check Today for the latest words.');
        return;
      }
      if (await startSession(candidate.key, 'learn', practiceAudio, new Date(), database, true)) go('study', candidate.id);
    });
  }

  async function finishStudy() {
    go('today');
  }

  function browsePack(target: Pack) {
    setBrowsing(target.id);
    go('library');
  }

  function offerSourceStudy(target: Pack, message: string) {
    setNotice(message);
    setStudyOffer(target);
    cloud.syncNow();
  }

  function refreshSource(target: Pack) {
    if (!account || !online) return;
    perform(async () => {
      const map = await database.sourceMaps.get(target.key);
      if (!map) throw new Error('Open the source while online before reprocessing it.');
      if (isCuratedSource(map.document)) return;
      const lexicon = await loadSharedLexicon(database, account);
      const cards = await refreshSourceSelection(map, lexicon, target.locale);
      const updated = await saveSourcePack(database, account, target.title, target.locale, map.document, cards, target.id);
      offerSourceStudy(updated, `${updated.title} was reprocessed.`);
    });
  }

  function chooseOnlinePack(release: CatalogPack) {
    if (!account || !online) return;
    perform(async () => {
      setDownloading(release.pack_key);
      try {
        const installed = await installCloudPack(database, account, release);
        await selectCloudCollection(database, installed.id);
        setBrowsing(installed.id);
        setNotice(`${installed.title} is available offline.`);
        go('today');
      } finally {
        setDownloading(undefined);
      }
    });
  }

  if (!snapshot && !fatal) return null;

  const title = page === 'listen' ? 'Listen' : page === 'library' ? 'Library' : page === 'progress' ? 'Progress' : page === 'settings' ? 'Settings' : page === 'practice' ? 'Practice' : 'Today';
  return <div className="app-shell" data-page={page}>
    <dialog ref={promptRef} className="dive-dialog" aria-labelledby="dive-title" onCancel={() => setPendingAction(undefined)}>
      <Focus size={32}/><h2 id="dive-title">Start with Deep Dive?</h2>
      <p>You’ve saved {saved.length} words. Practise five together while they’re fresh.</p>
      <button className="button primary" onClick={() => {setPendingAction(undefined);openTuition();}}>Start Deep Dive</button>
      <button className="button subtle" onClick={() => {setPendingAction(undefined);pendingAction?.();}}>Continue anyway</button>
    </dialog>
    <GoalCelebration achievement={achievement} onDismiss={dismiss} />
    <UpdateNotice safe={page === 'today' && !busy && !achievement} />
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
        {pages.filter(p => p.id !== 'listen' || listenEnabled).map(({ id, icon: Icon, label }) => <a href={`#${id}`} key={id} onClick={event => {
            if (id === 'practice' && page !== 'practice' && recommend(() => go('practice'))) event.preventDefault();
          }}
          className={page === id || (id === 'today' && page === 'study') ? 'active-link' : undefined}
          aria-current={page === id ? 'page' : undefined}><Icon size={17} aria-hidden="true" /> <span>{label}</span></a>)}
      </nav>
      {listenEnabled && <a className="settings-shortcut" href="#settings" aria-label="Settings" aria-current={page === 'settings' ? 'page' : undefined}><Settings2 size={21}/></a>}
      {!online && <span className="offline-indicator" role="status"><WifiOff size={17} aria-hidden="true" /> Offline</span>}
    </div></header>
    <ListeningProvider snapshot={snapshot ?? undefined} voices={voices}><main className="workspace" id="main-content" ref={workspace} tabIndex={-1}>
      <div className="page">
        {page !== 'study' && page !== 'tuition' && (page !== 'listen' || !studyCollection) && <header className={page === 'today' ? 'page-heading today-heading' : 'page-heading'}>
          <h1>{title}</h1>
          {page === 'library' && (!account || cloudSourceAuthoring) && !creatingSource &&
            <button type="button" className="button primary compact" disabled={Boolean(account && !online) || busy} onClick={() => setCreatingSource(true)}>Create a pack</button>}
          {page === 'today' && <p className="today-date">{dateLabel.format(now)}</p>}
        </header>}
        {fatal && <><Blank icon={<CircleHelp size={24} />} title="Local storage is unavailable">{fatal}</Blank><MaintenancePanel busy={busy} account={Boolean(account)} resetAvailable={resetAvailable} error={maintenanceError} onAction={maintain}/></>}
        {!account && authError && page !== 'settings' && <p role="alert" className="message error">{authError} <a href="#settings">Sign in</a></p>}
        {account && cloud.syncError && <div role="alert" className="message error">
          <span>{cloud.syncError}</span>
          <button type="button" className="button secondary compact" disabled={!online} onClick={cloud.syncNow}>Retry sync</button>
        </div>}
        {error && <div role="alert" className="message error"><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError('')}><X size={17} /></button></div>}
        {notice && <div role="status" className="message"><Check size={18} /><span>{notice}</span><button aria-label="Dismiss message"
          onClick={() => { setNotice(''); setStudyOffer(undefined); }}><X size={17} /></button></div>}
        {studyOffer && page === 'library' && <SourceStudyOffer pack={studyOffer} snapshot={snapshot}
          busy={busy} onStudy={() => { learn('learn', studyOffer); setStudyOffer(undefined); }} />}
        <Suspense fallback={<p role="status">Loading…</p>}>
        {page === 'listen' && listenEnabled && !studyCollection && <>
          {snapshot && <CourseListening positions={snapshot.cloudState?.listening} packs={snapshot.packs} focus={focus?.id} profile={database.name}/>}
          <ListenHome songs={songs} play={playCollection}
          create={!account || cloudSourceAuthoring ? () => {setCreatingSource(true);go('library');} : undefined} /></>}
        {page === 'listen' && listenEnabled && listenPack && <ListenPlayer key={listenPack.id} account={account} pack={listenPack} backLabel={fromListen ? 'Listen' : 'Library'} initialQuery={listenQuery} onBack={()=>{if (!fromListen) setBrowsing(listenPack.id);setListenQuery(undefined);go(fromListen ? 'listen' : 'library');}}/>}
        {page === 'listen' && listenEnabled && studyCollection==='demo' && <ListenDemo/>}
        {page === 'listen' && studyCollection && studyCollection!=='demo' && (!listenEnabled || !listenPack) && <p className="muted">This recording is unavailable. <a href="#library">Browse Library</a></p>}
        {snapshot && page === 'today' && <Today onListen={focus&&listenEnabled&&songCollections.has(focus.id)?()=>playCollection(focus.id):undefined} vocabulary={vocabulary!} pack={focus} snapshot={snapshot} now={now}
          busy={busy} audio={practiceAudio} saved={saved} onPractice={() => {if (!recommend(() => go('practice'))) go('practice');}} onTuition={() => openTuition()} onStart={startDaily} onAlternative={continueElsewhere} onLibrary={() => go('library')} />}
        {snapshot && page === 'practice' && <SentencePractice snapshot={snapshot} now={now} onSentenceComplete={(id,result) => celebrateReview(() => recordSentenceCompletion(id, database, new Date(), result))} />}
        {snapshot && page === 'tuition' && !visibleTuition && <Blank icon={<Check size={24} />} title="Deep Dives are caught up"><a href="#today">Back to Today</a></Blank>}
        {snapshot && pack && page === 'library' && <>
          {(!account || cloudSourceAuthoring) && creatingSource && <SourceCreator account={account} busy={busy} perform={perform} onClose={() => setCreatingSource(false)}
              onSaved={async (created, listenSearch,warning) => {
                if(warning)setError(warning);
                if(account) await selectCloudCollection(database, created.id);
                else selectGuestCollection(created.id);
                setBrowsing(created.id);
                setCreatingSource(false);
                if (listenEnabled && listenSearch) { setFromListen(false);setListenQuery(listenSearch);go('listen',created.id); }
                else offerSourceStudy(created, `${created.title} was saved ${account?'to your account':'on this device'}.`);
              }} />}
          <div className="pack-shelf">
          {listenEnabled && <ListenFeature song={songs.find(p=>p.id===libraryPack?.id) ?? songs[0]} play={playCollection}/>}
          <Collections sessions={snapshot.sessions} packs={snapshot.packs.filter(p=>p.kind!=='practice'||p.id===focus?.id||snapshot.sessions.some(s=>s.packKey===p.key)||snapshot.introductions.some(i=>i.entryId.startsWith('demo-')))} focus={focus?.id} browsed={libraryPack?.id} vocabulary={vocabulary!}
            busy={busy} onBrowse={id=>{setBrowsing(id);requestAnimationFrame(()=>document.getElementById('pack-dictionary')?.focus());}} onFocus={selectCollection} />
          <div id="pack-dictionary" tabIndex={-1} className="dictionary-pane">
          {libraryPack?.kind === 'source' && <SourceExplorer key={'source:' + libraryPack.key} pack={libraryPack}
            refresh={account && cloudSourceAuthoring ? { run: () => refreshSource(libraryPack), disabled: busy || !online } : undefined}/>}
          {libraryPack && <Library key={libraryPack.key} pack={libraryPack} snapshot={snapshot} voices={voices} />}
          </div>
          <section className="collections" aria-label="Public courses">
            <h2>Discover</h2>
            <div className="collection-grid">
            {courses.filter(item=>newer(item,snapshot.releases) && !snapshot.packs.some(p=>p.id!==item.id && p.title===item.title)).map(item=>
              <button type="button" className="panel collection-card" key={item.id} disabled={busy || !online}
                onClick={()=>perform(async()=>{
                  setDownloading(item.id);setInstalling('Preparing…');
                  try {
                    const course=await downloadCourse(item);
                    await prepareMedia(await installResources(database,course),setInstalling);
                    await installPack(course,[],database);
                    if(snapshot.packs.some(p=>p.id===course.id)) return;
                    if(account) await selectCloudCollection(database,course.id);
                    else selectGuestCollection(course.id);
                    setBrowsing(course.id);
                  } finally {setDownloading(undefined);setInstalling('');}
                })}>
                {item.cover?<PackCrest pack={item} size={36}/>:<CloudDownload size={20}/>}
                <span><strong>{item.title}</strong><small>{item.locale==='pt-PT'?'European':'Brazilian'} Portuguese · {item.count} words{item.mediaBytes>0 && ` · ${(item.mediaBytes/1e6).toFixed(1)} MB total`}</small></span>
                <small>{downloading===item.id?installing:online?snapshot.packs.some(p=>p.id===item.id)?'Update':'Install':'Connect to install'}</small>
              </button>)}
            </div>
            {!account && <p className="muted small">Progress stays in this browser. <a href="#settings">Back up or sign in</a> to keep a copy.</p>}
          </section>
          {account && cloudAuth && <AvailablePacks account={Boolean(account)} online={online} state={cloud.catalogState}
            releases={cloud.catalog.filter((release) => !snapshot.packs.some((item) => item.id === release.collection_id))}
            busy={busy} downloading={downloading} onChoose={chooseOnlinePack} onRetry={cloud.syncNow} />}
          {buffer && snapshot.packs.some(pack => pack.kind !== 'practice') && <details className="quiet-tools"><summary>Study buffer</summary><BufferPanel buffer={buffer} hasFocus={Boolean(focus && focus.kind !== 'practice')} /></details>}
          </div>
        </>}
        {snapshot && pack && page === 'progress' && <ProgressPage account={account} active={selectionUnavailable ? undefined : pack} snapshot={snapshot} now={now}
          practiceAudio={practiceAudio} busy={busy} onPractice={(target, intent) => learn(intent, target)}
          tuitionPanel={<TuitionProgress cases={tuition} snapshot={snapshot} onStudy={openTuition} onRemove={item => perform(() => startTuition(item.entry.id,item.skill,database,new Date(),true))} />}
          onRestoreWord={id => perform(() => restoreReviewWord(id, database))} onBrowse={browsePack} onReview={(selectedSkills) => startDaily('review', selectedSkills)} />}
        {snapshot && pack && page === 'settings' && <Preferences key={JSON.stringify(snapshot.config)}
          snapshot={snapshot} busy={busy} perform={perform} notify={setNotice}
          select={(id) => account ? selectCloudCollection(database, id) : selectGuestCollection(id)}
          maintenancePanel={<MaintenancePanel busy={busy} account={Boolean(account)} resetAvailable={resetAvailable} error={maintenanceError} onAction={maintain}/>}
          accountPanel={<CloudAccount {...cloud} account={account} busy={busy} guestRevision={snapshot.cloudState?.guestRevision}
            error={authError} perform={perform} onMigrate={async revision => {
              await bringLocalProgress(database, collection,revision);
              cloud.syncNow();
              setNotice('Guest progress merged locally. Account sync will retry if interrupted.');
            }} />} />}
        {snapshot && ((page === 'tuition' && visibleTuition) || (page === 'study' && sessionReady)) && <DailyBars compact snapshot={snapshot} now={now}/>}
        {page === 'tuition' && roundComplete && <section className="panel section-panel tuition-progress">
          <h1>Deep Dive complete</h1>
          <h2>{currentRound.filter(item => item.stage !== 'flagged').length} of {currentRound.length} words strengthened</h2>
          {currentRound.map(item => <div key={item.key} className="tuition-row"><b>{item.entry.lemma}</b>
            <span>{item.stage === 'flagged' ? 'Flagged' : 'Graduated'}</span></div>)}
          {saved.length > 0 && <button className="button primary" onClick={() => openTuition()}>Practise remaining words</button>}
          <button className="button subtle" onClick={() => go('today')}>Back to Today</button>
        </section>}
        {snapshot && page === 'tuition' && visibleTuition && !roundComplete && <DeepDive key={`${visibleTuition.key}:${visibleTuition.previous}:${visibleTuition.stage}`} item={visibleTuition} snapshot={snapshot} voices={voices} busy={busy} pending={currentRound.filter(needsTuition).length}
          onSentenceComplete={id => celebrateReview(() => recordSentenceCompletion(id, database))}
          onPause={() => go('today')} onResume={nextInRound}
          onStep={(stage, answer = '') => performReview(async () => { if (!await recordTuition(visibleTuition.key, visibleTuition.previous, stage, answer, practiceAudio, database)) throw new Error('This lesson changed on another device. Please check the current step and try again.');
            if (round.length > 1 && ['guided','first','interlude','second','flag'].includes(stage)) {
              for (let offset = 1; offset < round.length; offset++) {
                const index = (roundIndex + offset) % round.length;
                if (currentRound.some(item => item.key === round[index] && inQueue(item))) { setRoundIndex(index); break; }
              }
            } })} />}
        {snapshot && page === 'study' && !visibleTuition && session && sessionPack && sessionEntry && sessionReady && <SessionView key={`${session.sessionId}:${session.cursor}:${session.prompts[session.cursor]?.entryId}:${session.prompts[session.cursor]?.skill}:${session.prompts[session.cursor]?.reference ?? ''}`}
          saved={saved.some(item => item.entry.id === sessionEntry.id)}
          onToggle={() => perform(async () => {
            const previous = saved.find(item => item.entry.id === sessionEntry.id);
            const skill = session.prompts[session.cursor].skill;
            if (skill === 'introduce' || session.feedback?.result !== 'incorrect') return;
            await startTuition(sessionEntry.id,previous?.skill ?? skill,database,new Date(),Boolean(previous));
          })}
          session={session} pack={sessionPack} voices={voices} busy={busy} perform={perform} performReview={performReview} hint={hint}
          onBack={() => go('today')} onFinish={finishStudy} />}
        {snapshot && page === 'study' && !visibleTuition && (!session || !sessionPack || !sessionReady) && !busy && <Blank icon={<BookOpenText size={24} />} title={session ? sessionPack ? 'Saved cards are being checked for completeness' : 'Session download needed' : 'No session in progress for this pack'}>
          <a href="#today">Go to today’s practice</a>
        </Blank>}
        </Suspense>
      </div>
    </main></ListeningProvider>
  </div>;
}

function SourceStudyOffer({ pack, snapshot, busy, onStudy }: {
  pack: Pack; snapshot?: StudySnapshot; busy: boolean; onStudy: () => void;
}) {
  if (!snapshot) return null;
  const plan = dailyPlan(pack, snapshot.introductions, snapshot.progress, snapshot.config, new Date());
  const saved = snapshot.sessions.some(({ id }) => id === pack.id);
  return <section className="panel source-study-offer" aria-label="Pack ready">
    <p>{number.format(plan.studyReady)} ready to study · {number.format(pack.entries.length - plan.studyReady)} in preparation</p>
    {(plan.next.length > 0 || plan.due.length > 0 || saved) && <button type="button" className="button primary compact"
      disabled={busy} onClick={onStudy}>{saved ? 'Resume session' : 'Start studying'}</button>}
  </section>;
}

function Today({ onListen,vocabulary, pack, snapshot, now, busy, audio, saved, onPractice, onTuition, onStart, onAlternative, onLibrary }: {
  onListen?:()=>void;vocabulary: Vocabulary; pack?: Pack; snapshot: StudySnapshot; now: Date; busy: boolean; audio: boolean;
  saved: import('./tuition').TuitionCase[]; onPractice: () => void; onTuition: () => void;
  onAlternative: (pack: Pack) => void; onStart: (intent: 'review' | 'learn' | 'daily') => void; onLibrary: () => void;
}) {
  const plan = globalDailyPlan(snapshot.packs, pack, snapshot.introductions, snapshot.progress, snapshot.config, now, audio);
  const availableReviews = plan.due.length;
  const reviewSession = snapshot.sessions.find(({ type }) => type === 'review');
  const learningSession = snapshot.sessions.find(({ id, type }) => id === pack?.id && type === 'learn');
  const offer = !learningSession && !plan.next.length ? plan.alternative : undefined;
  const paused = !learningSession && !plan.next.length && pack ? snapshot.sessions
    .filter(s => s.type === 'learn' && s.id !== pack.id)
    .sort((a,b) => b.createdAt.localeCompare(a.createdAt))
    .map(s => snapshot.packs.find(p => p.id === s.id && p.kind !== 'practice')).find(Boolean) : undefined;
  const suggestion = paused || offer?.pack;
  const due = plan.due.length;
  const reviewPacks = new Set(plan.due.map(({ pack: source }) => source.id)).size;
  const started = vocabulary.startedIds;
  const introduced = pack?.entries.filter(({ id }) => started.has(id)).length ?? 0;
  const finished = pack && introduced > 0 && introduced === pack.entries.length;
  const source = suggestion ?? pack;
  const round = learningSession ?? (paused && snapshot.sessions.find(s => s.type === 'learn' && s.id === paused.id));
  // Preview the words behind Resume, even after the last introduction filled today's quota.
  const remaining = new Set(round?.prompts.slice(round.cursor).map(prompt => prompt.entryId));
  const previewWords = round && source ? source.entries.filter(entry => remaining.has(entry.id)) : offer?.entries ?? plan.next;
  const learnLabel = suggestion ? (paused ? 'Resume ' : 'Continue with ') + suggestion.title : learningSession ? 'Resume learning' : 'Learn new words';
  const canLearn = Boolean(suggestion || learningSession || plan.next.length);
  const reviewLabel = reviewSession ? 'Resume reviews' : 'Review a round';
  const canReview = Boolean(availableReviews || reviewSession);
  const newDetail = paused ? paused.title : offer ? offer.pack.title
    : learningSession ? 'Round in progress' : !plan.target ? 'Paused in Settings' : !plan.allowance ? 'Daily target reached'
      : !plan.next.length ? 'No new cards ready' : plan.next.length < plan.allowance && plan.alternative
        ? 'Then ' + plan.alternative.pack.title : plan.next.length < plan.allowance ? 'Ready in this pack' : 'Preview words';
  const missing = (snapshot.cloudState?.enrolled ?? []).filter((id) => !snapshot.packs.some((item) => item.id === id));
  return <div className="today-layout">
    <section className="feature" aria-label="Current focus">
      <div className="feature-art" aria-hidden="true">
        {pack?.cover ? <PackCrest pack={pack} size={480}/> : <img alt="" src={pack?.id === filmId ? filmCover : beachCover}/>}
      </div>
      <div className="feature-body">
        <span className="eyebrow">{finished ? 'All words studied' : 'Current focus'}</span>
        <h2>{pack?.title.replace(' (full-film preview)', '') ?? 'Choose a collection'}</h2>
        {pack && <PackBar key={pack.key} pack={pack} vocabulary={vocabulary} compact/>}
        <div className="focus-actions">{onListen&&<button className="listen-launch" onClick={onListen}><Play size={15} fill="currentColor"/> Listen</button>}
        <button className="feature-link" onClick={onLibrary}>{finished ? 'Choose your next focus' : 'Change focus'} <ArrowRight size={15}/></button></div>
      </div>
    </section>
    <aside className="daily-summary" aria-label="Daily progress">
      <h2>Daily goals</h2>
      <DailyBars snapshot={snapshot} now={now}/>
    </aside>
    <section className="agenda" aria-label="Today’s plan">
      <h2>Study plan</h2>
      {saved.length > 0 && <div className={'agenda-extra dive-row' + (saved.length >= 5 ? ' recommended' : '')}>
        <span className="agenda-icon"><Focus size={20}/></span>
        <div><strong>{saved.length >= 5 ? 'Start here · ' : ''}Deep Dive · {saved.length}</strong>
          <small>{saved.length === 4 ? 'One more word for a full set' : saved.slice(0,5).map(item => item.entry.lemma).join(' · ')}</small></div>
        <button className={'button compact ' + (saved.length >= 5 ? 'primary' : 'secondary')} aria-label="Continue Deep Dive" disabled={busy} onClick={onTuition}>Start <ArrowRight size={16}/></button>
      </div>}
      <TodayPlanCards pack={source} plan={{...plan, next:previewWords}} global reviewPacks={reviewPacks}
        actions={{
          new: {detail:newDetail,button:canLearn && <button className="button primary compact" aria-label={learnLabel} disabled={busy}
            onClick={() => suggestion ? onAlternative(suggestion) : onStart('learn')}>{learningSession || paused ? 'Resume' : offer ? 'Continue' : 'Learn'} <ArrowRight size={16}/></button>},
          review: {detail:reviewSession ? 'Round in progress' : availableReviews ? `${availableReviews} available · ${reviewPacks} ${reviewPacks===1?'pack':'packs'}` : due ? 'In Deep Dive' : 'All caught up',
            button:canReview && <button className={`button compact ${canLearn ? 'secondary' : 'primary'}`} disabled={busy} aria-label={reviewLabel} onClick={() => onStart('review')}>{reviewSession ? 'Resume' : 'Review'} <ArrowRight size={16}/></button>}
        }}/>
      <a className="agenda-extra" href="#practice" onClick={event => {event.preventDefault();onPractice();}}><span className="agenda-icon"><Headphones size={20}/></span>
        <div><strong>Sentence practice</strong><small>Listen and build</small></div><ArrowRight size={18}/></a>
    </section>
    <div className="week-summary"><TodayActivity snapshot={snapshot} now={now}/><Lifetime count={started.size}/></div>
    {missing.length > 0 && <p className="muted small">{missing.length} packs awaiting download.</p>}
  </div>;
}

function ListenFeature({song,play}: {song?:Pack;play:(id:string)=>void}) {
  return <section className="library-player spotlight" aria-label="Featured recording">
    <div className="disc">{song?.cover ? <PackCrest pack={song} size={48}/> : <AudioLines size={32}/>}</div>
    <div className="track-info"><small>{song ? 'Listen' : 'Listen · 9 sec sample'}</small>
      <strong>{song?.title ?? 'Depois da chuva'}</strong>
      <span>Follow the words as you listen</span>
    </div>
    {song ? <button className="listen-launch" onClick={()=>play(song.id)}><Play size={15} fill="currentColor"/>{song.edition==='Audio or video recording'?'Play audio':'Play song'}</button>
      : <a className="listen-launch" href="#listen/demo"><Play size={15} fill="currentColor"/>Try Listen</a>}
  </section>;
}

function ListenHome({songs,play,create}: {songs:Pack[];play:(id:string)=>void;create?:()=>void}) {
  return <div className="listen-home">
    <ListenFeature song={songs[0]} play={play}/>
    <div className="activity-heading"><h2>{songs.length ? 'More to listen to' : 'Your recordings'}</h2>{create && <button className="button secondary compact" onClick={create}>Create a pack</button>}</div>
    {!songs.length && <p className="muted">Add a song or audio pack from your <a href="#library">Library</a> to listen here.</p>}
    {songs.slice(1).map(p=><button key={p.id} className="recording-row" onClick={()=>play(p.id)}>
      {p.cover ? <PackCrest pack={p} size={42}/> : <Headphones size={24}/>}
      <span><strong>{p.title}</strong><small>{number.format(p.entries.length)} {p.entries.length===1?'word':'words'}</small></span><Play size={17} fill="currentColor"/>
    </button>)}
    {songs.length>0 && <a className="recording-row" href="#listen/demo"><AudioLines size={24}/><span>Depois da chuva<small>Sample · 9 sec</small></span><Play size={17}/></a>}
  </div>;
}

function Collections({ sessions, packs, focus, browsed, vocabulary, busy, onBrowse, onFocus }: {
  sessions: StudySnapshot['sessions']; packs: Pack[]; focus?: string; browsed?: string; vocabulary: Vocabulary; busy: boolean;
  onBrowse: (id: string) => void; onFocus: (id: string) => void;
}) {
  const started = vocabulary.startedIds;
  const ordered = [...packs].sort((a,b) => Number(b.id === focus) - Number(a.id === focus)
    || Number(a.kind === 'practice') - Number(b.kind === 'practice') || a.title.localeCompare(b.title));
  return <section className="collections organized-collections" aria-labelledby="collection-title">
    <h2 id="collection-title">Collections <small>{packs.length}</small></h2>
    <div className="collection-grid">{ordered.map((pack) => {
        const film = pack.id === filmId;
        const Icon = film ? Clapperboard : BookOpenText;
        return <article className="panel organized-collection" key={pack.id}>
          <button type="button" className="collection-card" aria-label={pack.title + ' · Browse vocabulary'} aria-pressed={browsed === pack.id} disabled={busy} onClick={() => onBrowse(pack.id)}>
            {pack.cover ? <PackCrest pack={pack} size={38} /> : film ? <img className="collection-film-art" src={filmCover} alt="" /> : <Icon size={22} aria-hidden="true" />}
            <span><strong>{pack.title}</strong><small>{focus === pack.id ? 'Current focus · ' : ''}{pack.entries.filter(entry => !started.has(entry.id) && isStudyReady(entry, pack)).length} ready to learn{sessions.some(session => session.type === 'learn' && session.id === pack.id) ? ' · Learning paused' : ''}</small></span>
            <Search size={17} aria-hidden="true" />
          </button>
          <PackBar pack={pack} vocabulary={vocabulary} compact/>
          {focus !== pack.id && <button type="button" className="button subtle compact collection-focus" disabled={busy} onClick={() => { onBrowse(pack.id); onFocus(pack.id); }}>Make learning focus</button>}
        </article>;
      })}</div>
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
            <p className="muted small">{releases.length ? 'Could not refresh the catalog. Showing your last available packs.' : 'Online packs are temporarily unavailable.'}</p>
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
          {'source_id' in release && release.cover ? <PackCrest pack={{ cover: release.cover }} size={30} />
            : <CloudDownload size={18} aria-hidden="true" />}
          <span><strong>{title}</strong>{info && <small>{info}</small>}</span>
          <small>{downloading === release.pack_key ? 'Downloading…' : 'Choose pack'}</small>
        </button>;
      })}
    </div>}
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
  const [expanded,setExpanded] = useState(false);
  const visible = expanded || Boolean(phrase);
  const registers = [...new Set(pack.entries.map((entry) => entry.register))].sort();
  const film = ['draft', 'pilot', 'preview', 'complete'].includes(pack.kind);
  const filtered = !visible ? [] : pack.entries.filter((entry) => (!register || entry.register === register)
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

    <div className="activity-heading"><h2>{pack.title}</h2><button className="button subtle compact" aria-expanded={visible}
      onClick={()=>{setExpanded(!visible);setSearch('');setActive(undefined);setRegister('');setLimit(60);}}>{visible ? 'Hide words' : 'Browse words'}</button></div>
    <div className="library-toolbar">
      <label className="search-field"><Search size={20} /><span className="sr-only">Search words</span>
        <input ref={searchInput} placeholder="Search words or meanings" value={search}
          onChange={(event) => { setSearch(event.target.value); setLimit(60); }} /></label>
      {visible && <><label className="select-shell"><ListFilter size={17} /><span className="sr-only">Sort order</span>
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
    </>}
    </div>
    {visible && <><div className="library-caption"><strong>{pack.title}</strong><span>{number.format(filtered.length)} {filtered.length === 1 ? 'word' : 'words'}</span></div>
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
        audioLocale={pack.sourceAudioLocales?.[active.id]}
        studyReady={pack.kind !== 'practice' ? isStudyReady(active, pack) : undefined}
        hideTiming={snapshot.config.spoilers || pack.kind === 'draft'} onClose={() => {
          setActive(undefined);
          requestAnimationFrame(() => (activeRow.current?.isConnected ? activeRow.current : searchInput.current)?.focus());
        }} />}
    </div></>}
  </>;
}

function WordDetail({ entry, demo, voices, hideTiming, studyReady, audioLocale, onClose }: {
  entry: Entry; demo: boolean; voices: SpeechSynthesisVoice[]; hideTiming: boolean; studyReady?: boolean;
  audioLocale?: Pack['locale']; onClose: () => void;
}) {
  const [comparison, setComparison] = useState(false);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const selected = comparison ? entry.comparison : undefined;
  const locale = selected ? 'pt-PT' : audioLocale ?? entry.locale;
  const pronunciation = selected ? selected.pronunciation : entry.pronunciation;
  const example = selected?.example ?? entry.example;
  const voice = demo ? localeVoice(voices, locale) : undefined;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    detailTitle.current?.focus();
    return () => sheet.close();
  }, []);
  return <dialog ref={dialog} className="word-sheet" aria-labelledby="word-title"
    onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <article className="panel word-detail">
    <button className="icon-button word-close" onClick={onClose} aria-label="Close word details"><X size={19} /></button>
    <div className="word-detail-tags"><span>{locale}</span><span>{entry.register}</span>
      {studyReady !== undefined && <span>{studyReady ? 'Ready to study' : 'In preparation'}</span>}</div>
    <h2 id="word-title" ref={detailTitle} tabIndex={-1} lang={locale}>{selected?.lemma ?? entry.lemma}</h2><p>{entry.gloss}</p>
    {pronunciation && <p className="ipa">{pronunciation.ipa}</p>}
    {imageForEntry(entry) && <AssetImage id={imageForEntry(entry)!} label={entry.gloss} />}
    {entry.comparison && <button type="button" className="button secondary compact" aria-pressed={comparison}
      onClick={() => setComparison(!comparison)}>{comparison ? 'Brazilian Portuguese' : 'European Portuguese'}</button>}
    {entry.usage_note && <p className="muted">{entry.usage_note}</p>}
    {teachingProfile(entry).explanation && <details className="tuition-note"><summary>Teaching notes</summary>
      <p>{teachingProfile(entry).explanation}</p>{teachingProfile(entry).syllables && <p>{teachingProfile(entry).syllables} · Stress on {teachingProfile(entry).stress}</p>}
      {teachingProfile(entry).memoryAid && <p>{teachingProfile(entry).memoryAid}</p>}
      {teachingProfile(entry).confusions?.map(other => <p key={other.lemma}><b>{other.lemma}</b> · {other.distinction}</p>)}
      {teachingProfile(entry).examples?.map(example => <blockquote key={example.sentence} className="example-box"><b lang={locale}>{example.sentence}</b><p>{example.translation}</p></blockquote>)}
    </details>}
    {selected?.note && <p className="muted">{selected.note}</p>}
    {example && <div className="example-box"><p lang={locale}>{example.sentence}</p><span>{example.translation}</span></div>}
    <div className="word-audio" key={locale}>
      <AudioButton sense={entry.id} locale={locale} kind="word" id={selected ? selected.word_audio : entry.media.word_audio}
        text={selected?.lemma ?? entry.lemma} label="Word" voice={voice} />
      {example && <AudioButton sense={entry.id} locale={locale} kind="example" id={selected ? selected.example_audio : entry.media.example_audio}
        text={example.sentence} label="Example" voice={voice} />}
    </div>
    {entry.forms.length > 1 && <p className="forms"><b>Observed forms</b><span lang={entry.locale}>{entry.forms.join(', ')}</span></p>}
    {!hideTiming && typeof entry.first_ms === 'number' && <p className="muted">First appearance at {timestamp(entry.first_ms)}</p>}
  </article></dialog>;
}

function Preferences({ snapshot, busy, perform, notify, select, accountPanel, maintenancePanel }: {
  snapshot: StudySnapshot; busy: boolean; perform: Perform; notify: (message: string) => void; select: (id: string) => void | Promise<void>; accountPanel: ReactNode; maintenancePanel:ReactNode;
}) {
  const database = useStudyDatabase();
  const [form, setForm] = useState(snapshot.config);
  const [activityGoal, setActivityGoal] = useState(() => {
    const now = new Date();
    return goalOn(activatePendingGoal(snapshot.config, now), dayKey(now, snapshot.config.timezone));
  });
  const [preview, setPreview] = useState<Backup>();
  const [includePersonal,setIncludePersonal]=useState(false);
  const [restoreSettings, setRestoreSettings] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState<string>();
  const importRef = useRef<HTMLInputElement>(null);
  const backupRef = useRef<HTMLInputElement>(null);

  function save(event: FormEvent) {
    event.preventDefault();
    perform(async () => {
      const settings = { ...form };
      const today = dayKey(new Date(), settings.timezone);
      const tomorrow = nextDate(today);
      if (activityGoal !== goalOn(snapshot.config, today) || settings.activityGoals?.[tomorrow] !== undefined) {
        settings.activityGoals = { ...settings.activityGoals, [today]: activityGoal };
        // Replace any remaining scheduled change from the previous release.
        if (settings.activityGoals[tomorrow] !== undefined) settings.activityGoals[tomorrow] = activityGoal;
      }
      await updateSettings(settingsSchema.parse(settings), database);
      notify('Practice preferences saved.');
    });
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
    <section className="panel section-panel">
      <h2>Practice preferences</h2>
      <form className="preferences-form" onSubmit={save}>
        <label className="input-label">New words per day
          <input required type="number" min={0} max={60} value={form.dailyNew}
            onChange={(event) => setForm({ ...form, dailyNew: event.currentTarget.valueAsNumber })} />
        </label>
        <label className="input-label">Daily answer goal
          <input required type="number" min={1} max={1000} value={activityGoal}
            onChange={(event) => setActivityGoal(event.currentTarget.valueAsNumber)} />
          <small className="muted">Changes apply today. Earlier days keep their original goals.</small>
        </label>
        <label className="input-label">Daily sentence goal
          <input required type="number" min={0} max={100} value={form.dailySentences ?? 3}
            onChange={(event) => setForm({ ...form, dailySentences: event.currentTarget.valueAsNumber })} />
        </label>
        <label className="input-label">Extra listening practice
          <select value={form.accent ?? 'source'} onChange={event=>setForm({...form,accent:event.target.value as typeof form.accent})}>
            <option value="source">Collection accent</option>
            <option value="pt-BR">Brazilian Portuguese</option>
            <option value="pt-PT">European Portuguese</option>
            <option value="both">Both accents</option>
          </select>
          <small className="muted">Uses installed voices after you answer. Graded audio follows the collection.</small>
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
    {accountPanel}
    <StoragePanel snapshot={snapshot}/>
    {maintenancePanel}
    <details className="panel settings-tools" id="packs"><summary><CloudDownload size={19}/> Collection packs</summary>
    <section className="section-panel">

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
    </details>
    <details className="panel settings-tools" open={preview ? true : undefined}><summary><DatabaseBackup size={19}/> Backup and restore</summary>
    <section className="section-panel">
      <p className="muted">Save your review history and preferences. Keep collection packs separately for reinstalling media.</p>
      {!database.account && snapshot.packs.some(p=>p.kind==='source') && <label className="checkbox">
        <input type="checkbox" checked={includePersonal} onChange={event=>setIncludePersonal(event.target.checked)}/>
        Include private pack text and listening edits. Keep the original audio files separately.
      </label>}
      <div className="button-group">
        <button className="button secondary" disabled={busy} onClick={() => perform(async () => {
          const backup=await makeBackup(database,includePersonal);
          if(new Blob([JSON.stringify(backup)]).size>64*1024*1024) throw new Error('Backup exceeds 64 MB. Export progress separately.');
          downloadJson(backup, `lusolex-backup-${new Date().toISOString().slice(0, 10)}.json`);
        })}>Export backup</button>
        <button className="button secondary" disabled={busy} onClick={() => backupRef.current?.click()}>Preview restore</button>
      </div>
      <input type="file" accept=".json,application/json" ref={backupRef} className="sr-only" tabIndex={-1}
        aria-label="Select a backup" onChange={(event) => { onPreview(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
      {preview && <div className="restore-preview">
        <h3>Backup contents</h3><p>{preview.reviews.length} reviews · {preview.introductions.length} introduced words</p>
        {preview.personal?.length && <p>{preview.personal.length} private packs with source text. Reattach local audio files after restoring.</p>}
        {preview.releases.some((key) => !snapshot.releases.some((pack) => pack.key === key) && !(!database.account && (availableCourses().some(c=>key.startsWith(c.id+'@')) || preview.personal?.some(row=>key===row.id+'@1.0.0'))))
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
      {snapshot.sessions.map((session) => {
        const name = session.id === mixedReviewId ? 'all collections' : snapshot.releases.find(({ key }) => key === session.packKey)?.title
          ?? snapshot.packs.find(({ id }) => id === session.id)?.title ?? session.id;
        return <div className="restore-preview" key={session.sessionId}>
          {confirmEnd === session.sessionId ? <>
            <p>End your session in {name}? Saved answers will remain in your history.</p>
            <div className="button-group">
              <button type="button" className="button secondary compact" disabled={busy} onClick={() => perform(async () => {
                await endSession(session.sessionId, database); setConfirmEnd(undefined); notify('Session ended.');
              })}>End session</button>
              <button type="button" className="button subtle compact" onClick={() => setConfirmEnd(undefined)}>Cancel</button>
            </div>
          </> : <button className="button subtle compact" onClick={() => setConfirmEnd(session.sessionId)}>End session in {name}</button>}
        </div>;
      })}
    </section></details>
  </div>;
}
