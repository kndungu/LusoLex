import { useEffect, useRef } from 'react';
import { digest, type Pack, type Entry } from './pack';
import { dayKey, imageForEntry, isStudyReady, sharedVisualDigest } from './study';
import { sharedAudioDigest } from './shared-cards';
import { pronunciationFor } from './pronunciations';
import type { StudySnapshot } from './db';

const base = import.meta.env.BASE_URL;
const pending = new Map<string,Promise<Blob>>();
export function verifiedMedia(hash:string, extension:'mp3'|'webp', pin=false) {
  const url=base+'shared-media/'+hash+'.'+extension;
  const key=url+(pin?'#pin':'');
  if (!pending.has(key)) pending.set(key,(async()=>{
    const cache = 'caches' in window ? await caches.open('lusolex-media-v1-'+base).catch(()=>undefined) : undefined;
    if(pin && !cache) throw new Error('Offline storage unavailable. Check your browser storage permissions.');
    const saved=await cache?.match(url);
    const response=saved ?? await fetch(url,{signal:AbortSignal.timeout(15000)});
    const blob=await response.blob();
    if(!response.ok || await digest(await blob.arrayBuffer())!==hash){
      await cache?.delete(url);
      throw new Error('Could not verify a learning resource. Please retry.');
    }
    if(!saved && cache) {
      const write=cache.put(url,new Response(blob));
      if(pin) await write; else await write.catch(()=>{});
    }
    return blob;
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

export function upcomingMedia(snapshot:StudySnapshot,focus:Pack,now:number) {
  const started=new Set(snapshot.introductions.map(r=>r.entryId));
  const due=new Set(snapshot.progress.filter(r=>r.card.due.getTime()<=now+2*86400000).map(r=>r.entryId));
  const files=new Map<string,'mp3'|'webp'>();
  const today=dayKey(new Date(now),snapshot.config.timezone);
  const learned=snapshot.introductions.filter(row=>dayKey(new Date(row.introducedAt),snapshot.config.timezone)===today).length;
  const target=snapshot.config.dailyNew;
  let allowance=2*target+Math.max(0,target-learned);
  for(const session of snapshot.sessions) {
    for(const prompt of session.prompts.slice(session.cursor)) due.add(prompt.entryId);
  }
  const seen=new Set<string>();
  for (const pack of [focus,...snapshot.packs.filter(p=>p.id!==focus.id)]){
    if(pack.kind==='practice') continue;
    const ranked=pack.kind==='course'?pack.entries:[...pack.entries].sort((a,b)=>
      (b.frequency??0)-(a.frequency??0)||a.id.localeCompare(b.id));
    const entries=ranked.filter(entry=>{
      if(!isStudyReady(entry,pack)) return false;
      if(due.has(entry.id) && started.has(entry.id)) return true;
      if(started.has(entry.id)||seen.has(entry.id)||allowance<=0) return due.has(entry.id);
      seen.add(entry.id); allowance--; return true;
    });
    for(const [hash,format] of resources(pack,entries)) files.set(hash,format);
  }
  return files;
}

export function useOfflineMedia(snapshot:StudySnapshot|undefined,focus:Pack|undefined){
  const prepared=useRef(new Set<string>());
  useEffect(()=>{
    if(!snapshot||!focus) return;
    const controller=new AbortController();
    const warm=()=>{
      if(document.hidden||!navigator.onLine) return;
      const files=upcomingMedia(snapshot,focus,Date.now());
      for(const hash of prepared.current) files.delete(hash);
      void prepareMedia(files,undefined,controller.signal).then(()=>{
        if(!controller.signal.aborted) for(const hash of files.keys()) prepared.current.add(hash);
      }).catch(()=>{ /* Retry on reconnect or the next study update. */ });
    };
    const timer=setTimeout(warm,1800);
    window.addEventListener('online',warm);
    return ()=>{clearTimeout(timer);controller.abort();window.removeEventListener('online',warm);};
  },[snapshot,focus]);
}
