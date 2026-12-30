import { useEffect, useRef, useState } from 'react';
import { digest, type Pack, type Entry } from './pack';
import { dayKey, imageForEntry, isStudyReady, sharedVisualDigest } from './study';
import { sharedAudioDigest } from './shared-cards';
import { pronunciationFor } from './pronunciations';
import type { StudyDatabase, StudySnapshot } from './db';

const base = import.meta.env.BASE_URL;
export const mediaCacheName='lusolex-media-v1-'+base;
export type Mode='auto'|'full'|'demand';
export type Modes=Record<string,Mode>;
const modeKey=(profile:string)=>'lusolex.media-mode.'+profile;
const reservePrefix='lusolex.media-reserved.';
export function modesFor(profile:string):Modes {
  try {
    const raw=JSON.parse(localStorage.getItem(modeKey(profile))??'{}');
    return Object.fromEntries(Object.entries(raw).filter(([,v])=>v==='full'||v==='demand')) as Modes;
  } catch {return {};}
}
export function changeMode(profile:string,id:string,value:Mode){
  localStorage.setItem(modeKey(profile),JSON.stringify({...modesFor(profile),[id]:value}));
  window.dispatchEvent(new Event('lusolex-downloads'));
}
const pending = new Map<string,Promise<Blob>>();
export function verifiedMedia(hash:string, extension:'mp3'|'webp', pin=false) {
  const url=base+'shared-media/'+hash+'.'+extension;
  const key=url+(pin?'#pin':'');
  if (!pending.has(key)) pending.set(key,(async()=>{
    const cache = 'caches' in window ? await caches.open(mediaCacheName).catch(()=>undefined) : undefined;
    if(pin && !cache) throw new Error('Offline storage unavailable. Check your browser storage permissions.');
    const type=extension==='mp3'?'audio/mpeg':'image/webp';
    const saved=await cache?.match(url);
    if(saved){
      const bytes=await saved.arrayBuffer().catch(()=>undefined);
      if(bytes && await digest(bytes)===hash) return new Blob([bytes],{type});
      await cache?.delete(url);
    }
    const response=await fetch(url,{signal:AbortSignal.timeout(15000)});
    const bytes=await response.arrayBuffer();
    if(!response.ok || await digest(bytes)!==hash){
      await cache?.delete(url);
      throw new Error('Could not verify a learning resource. Please retry.');
    }
    if(cache) {
      // Avoid passing a Blob-backed response through WebKit's cache writer.
      const write=cache.put(url,new Response(bytes,{headers:{'Content-Type':type,'Content-Length':String(bytes.byteLength)}}));
      if(pin) await write; else await write.catch(()=>{});
    }
    return new Blob([bytes],{type});
  })().finally(()=>pending.delete(key)));
  return pending.get(key)!;
}

export function resources(pack:Pack, entries:Entry[]=pack.entries) {
  const files=new Map<string,'mp3'|'webp'>();
  for(const entry of entries){
    const locale=pack.sourceAudioLocales?.[entry.id] ?? entry.locale;
    for(const kind of ['word','example'] as const){
      const text=kind==='word'?entry.lemma:entry.example?.sentence;
      if(!text) continue;
      const ref=kind==='word'?entry.media.word_audio:entry.media.example_audio;
      const hash=ref?.startsWith('published-audio:') ? sharedAudioDigest(ref) : pronunciationFor({sense:entry.id,locale,kind,text})?.sha256 ??
        sharedAudioDigest(kind==='word'?entry.media.word_audio:entry.media.example_audio);
      if(hash) files.set(hash,'mp3');
    }
    const image=sharedVisualDigest(imageForEntry(entry) ?? '');
    if(image) files.set(image,'webp');
  }
  return files;
}

// Only stage the imminent study window for large automatic collections.
export async function installResources(database:StudyDatabase,pack:Pack){
  const mode=modesFor(database.name)[pack.id];
  if(mode==='demand') return new Map<string,'mp3'|'webp'>();
  if(mode==='full') return resources(pack);
  const [settings,introductions,progress]=await Promise.all([
    database.settings.get('settings'),database.introductions.toArray(),database.progress.toArray(),
  ]);
  const now=Date.now();
  const limit=settings?.value.dailyNew??10;
  const zone=settings?.value.timezone??'UTC';
  const date=dayKey(new Date(now),zone);
  const learned=introductions.filter(i=>dayKey(new Date(i.introducedAt),zone)===date).length;
  let remaining=2*limit+Math.max(0,limit-learned);
  const known=new Set(introductions.map(i=>i.entryId));
  const due=new Set(progress.filter(p=>p.card.due.getTime()<=now+172800000).map(p=>p.entryId));
  return resources(pack,pack.entries.filter(e=>known.has(e.id)?due.has(e.id):remaining-- > 0));
}

export async function prepareMedia(files:ReturnType<typeof resources>,progress?:(message:string)=>void,signal?:AbortSignal){
  const queue=[...files];
  let done=0, failed=false;
  async function worker(){
    while(queue.length && !failed && !signal?.aborted){
      const [hash,format]=queue.shift()!;
      try { await verifiedMedia(hash,format,true); }
      catch(error){failed=true;throw error;}
      if(!failed) progress?.(++done+' / '+files.size);
    }
  }
  await Promise.all([worker(),worker(),worker()]);
}

export function sessionMedia(snapshot:StudySnapshot){
  const files=new Map<string,'mp3'|'webp'>();
  const releases=new Map(snapshot.releases.map(pack=>[pack.key,pack]));
  for(const session of snapshot.sessions){
    for(const prompt of session.prompts.slice(session.cursor)){
      const pack=releases.get(prompt.packKey??session.packKey);
      const entry=pack?.entries.find(e=>e.id===prompt.entryId);
      if(pack && entry) for(const [hash,format] of resources(pack,[entry])) files.set(hash,format);
    }
  }
  return files;
}

export function reservedMedia(snapshot:StudySnapshot,modes:Modes,except?:string){
  const hashes=new Set(sessionMedia(snapshot).keys());
  for(const pack of snapshot.packs){
    if(pack.id===except || modes[pack.id]==='demand') continue;
    for(const hash of resources(pack).keys()) hashes.add(hash);
  }
  return hashes;
}

export async function removeDownload(snapshot:StudySnapshot,profile:string,pack:Pack){
  const cache=await caches.open(mediaCacheName);
  const keep=reservedMedia(snapshot,modesFor(profile),pack.id);
  for(const key of Object.keys(localStorage)){
    if(!key.startsWith(reservePrefix)||key===reservePrefix+profile) continue;
    for(const hash of JSON.parse(localStorage.getItem(key)??'[]')) keep.add(hash);
  }
  changeMode(profile,pack.id,'demand');
  // The same collection may have retained older revisions for suspended sessions.
  const files=resources(pack);
  for(const release of snapshot.releases){
    if(release.id===pack.id && release.key!==pack.key)
      for(const [hash,format] of resources(release)) files.set(hash,format);
  }
  for(const [hash,ext] of files){
    if(!keep.has(hash)) await cache.delete(base+'shared-media/'+hash+'.'+ext);
  }
  window.dispatchEvent(new Event('lusolex-downloads'));
}

export function upcomingMedia(snapshot:StudySnapshot,focus:Pack,now:number,modes:Modes={},deepDive:string[]=[]){
  const started=new Set(snapshot.introductions.map(r=>r.entryId));
  const due=new Set(snapshot.progress.filter(r=>r.card.due.getTime()<=now+2*86400000).map(r=>r.entryId));
  const files=sessionMedia(snapshot);
  const today=dayKey(new Date(now),snapshot.config.timezone);
  const learned=snapshot.introductions.filter(row=>dayKey(new Date(row.introducedAt),snapshot.config.timezone)===today).length;
  const target=snapshot.config.dailyNew;
  let allowance=2*target+Math.max(0,target-learned);
  const seen=new Set<string>();
  const saved=new Set(deepDive);
  const next=new Map<string,'mp3'|'webp'>();
  const full=new Map<string,'mp3'|'webp'>();
  for (const pack of [focus,...snapshot.packs.filter(p=>p.id!==focus.id)]){
    if(pack.kind==='practice'||modes[pack.id]==='demand') continue;
    const ranked=pack.kind==='course'?pack.entries:[...pack.entries].sort((a,b)=>
      (b.frequency??0)-(a.frequency??0)||a.id.localeCompare(b.id));
    for(const entry of ranked){
      if(!isStudyReady(entry,pack)) continue;
      const upcoming=!started.has(entry.id)&&!seen.has(entry.id)&&allowance>0;
      if(upcoming){seen.add(entry.id);allowance--;}
      const bucket=due.has(entry.id)||saved.has(entry.id)?files:upcoming?next:modes[pack.id]==='full'?full:null;
      if(bucket) for(const [hash,format] of resources(pack,[entry])) bucket.set(hash,format);
    }
  }
  for(const group of [next,full]) for(const [hash,format] of group) files.set(hash,format);
  return files;
}

export function useOfflineMedia(snapshot:StudySnapshot|undefined,focus:Pack|undefined,profile:string,deepDive:string){
  const prepared=useRef(new Set<string>());
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    function changed(){prepared.current.clear();refresh(n=>n+1);}
    function storage(e:StorageEvent){if(e.key===modeKey(profile)) changed();}
    window.addEventListener('lusolex-downloads',changed);
    window.addEventListener('storage',storage);
    return ()=>{window.removeEventListener('lusolex-downloads',changed);window.removeEventListener('storage',storage);};
  },[profile]);
  useEffect(()=>{
    if(!snapshot||!focus) return;
    const controller=new AbortController();
    const warm=()=>{
      if(document.hidden||!navigator.onLine) return;
      const modes=modesFor(profile);
      const files=upcomingMedia(snapshot,focus,Date.now(),modes,deepDive.split(','));
      for(const hash of prepared.current) files.delete(hash);
      if(!files.size) return;
      // Use the cache index on warm starts. Playback and manual repair verify bytes.
      void (async()=>{
        const cache=await caches.open(mediaCacheName);
        for(const request of await cache.keys()){
          const match=/\/([a-f0-9]{64})\.(mp3|webp)$/.exec(request.url);
          if(match && files.get(match[1])===match[2]){
            files.delete(match[1]);
            if(!controller.signal.aborted) prepared.current.add(match[1]);
          }
        }
        await prepareMedia(files,undefined,controller.signal);
      })().then(()=>{
        if(!controller.signal.aborted) for(const hash of files.keys()) prepared.current.add(hash);
      }).catch(()=>{ /* Retry on reconnect or the next study update. */ });
    };
    const timer=setTimeout(warm,1800);
    window.addEventListener('online',warm);
    document.addEventListener('visibilitychange',warm);
    return ()=>{clearTimeout(timer);controller.abort();window.removeEventListener('online',warm);document.removeEventListener('visibilitychange',warm);};
  },[snapshot,focus,profile,revision,deepDive]);
  const keys=snapshot?.packs.map(p=>p.key).join(',');
  const sessions=snapshot?.sessions.map(s=>s.sessionId+':'+s.cursor).join(',');
  useEffect(()=>{
    if(!snapshot) return;
    try{localStorage.setItem(reservePrefix+profile,JSON.stringify([...reservedMedia(snapshot,modesFor(profile))]));}
    catch { /* Optional cross-profile reservations. */ }
  },[profile,keys,sessions,revision]);
}
