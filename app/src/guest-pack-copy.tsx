import {useState} from 'react';
import type {Session} from '@supabase/supabase-js';
import {cloudAuth,installCloudPack,listCloudPacks,saveSourcePack} from './cloud';
import {db,selectCloudCollection,type StudyDatabase} from './db';
import {readCompanion,saveCompanion} from './listen/cloud';
import {companionSchema,type Companion} from './listen/model';
import {sourceDocumentSchema,sourceCardsSchema,hashSource,isCuratedSource} from './source-pack';
import {useStudyDatabase} from './study-database-context';

export function portableCompanion(raw?:Companion){
  if(!raw)return;
  const {collectionId,sourceEnglish,sourceTiming,tracks,active}=companionSchema.parse(raw);
  const links=tracks.filter(track=>!track.localHash);
  if(!links.length && !sourceEnglish && !sourceTiming)return;
  return {collectionId,sourceEnglish,sourceTiming,tracks:links,revision:0,
    active:links.some(track=>track.videoId===active)?active:null};
}

async function previewCopy(key:string){
  const [pack,map]=await Promise.all([db.packs.get(key),db.sourceMaps.get(key)]);
  if(!pack || !map || pack.kind!=='source' || !/^source-[a-f0-9]{64}$/.test(pack.id))
    throw new Error('This guest pack is unavailable.');
  const document=sourceDocumentSchema.parse(map.document);
  const cards=sourceCardsSchema.parse(map.cards);
  const sourceId=await hashSource(document);
  if(isCuratedSource(document) || pack.sourceHash!==sourceId ||
    cards.some(({sense})=>sense.kind==='canonical' && !sense.packKey.startsWith('public-')))
    throw new Error('This collection cannot be copied from this browser.');
  const companion=portableCompanion(await db.listenCompanions.get(pack.id));
  const revision=await hashSource({key,title:pack.title,locale:pack.locale,sourceId,cards,companion});
  return {pack,document,cards,sourceId,companion,revision};
}
type Preview=Awaited<ReturnType<typeof previewCopy>>;

async function copyPack(database:StudyDatabase,account:Session,preview:Preview,includeListen:boolean){
  if(!navigator.onLine || !cloudAuth)throw new Error('Connect to the internet to copy a pack.');
  const {pack,document,cards,sourceId,companion,revision}=await previewCopy(preview.pack.key);
  if(revision!==preview.revision)throw new Error('The guest pack changed. Reopen Settings and review it again.');
  const auth=await cloudAuth();
  const current=(await auth.getSession()).data.session;
  if(current?.user.id!==account.user.id || database.account!==account.user.id)throw new Error('Please sign in again.');
  const catalog=await listCloudPacks(account,new AbortController().signal);
  const existing=catalog.find(row=>row.collection_id===pack.id);
  if(existing && (!('source_id' in existing) || existing.source_id!==sourceId))
    throw new Error('A different account pack already uses this identifier. No changes were made.');
  const installed=existing ? await installCloudPack(database,account,existing)
    : await saveSourcePack(database,account,pack.title,pack.locale,document,cards,pack.id);
  if(installed.sourceHash!==sourceId)throw new Error('The account copy could not be verified.');
  await database.transaction('rw',database.cloudState,database.outbox,async()=>{
    const state=await database.cloudState.get('sync');
    if(state?.enrolled?.includes(pack.id))return;
    await selectCloudCollection(database,pack.id);
    if(state?.selection && state.selection!==pack.id)await selectCloudCollection(database,state.selection);
  });
  if(includeListen && companion){
    try{
      const latest=await readCompanion(account,database,pack.id);
      if(latest.revision || ('pending' in latest && latest.pending))
        return 'The pack is in your library. Your existing account Listen setup was kept.';
      await saveCompanion(account,database,companion);
    }catch{
      throw new Error('The pack was copied. Listen setup could not be confirmed. Check Listen before retrying.');
    }
  }
  return existing?'Already in your account library.':'Copied to your account library. The guest copy stays on this device.';
}

export function GuestPackCopy({account,keys,busy,syncNow,perform}:{
  account:Session;keys:string[];busy:boolean;syncNow:()=>void;perform:(action:()=>Promise<void>)=>void;
}){
  const database=useStudyDatabase();
  const [items,setItems]=useState<Preview[]>([]);
  const [unavailable,setUnavailable]=useState(0);
  const [selected,select]=useState('');
  const [includeListen,setIncludeListen]=useState(false);
  const [message,setMessage]=useState('');
  const item=items.find(row=>row.pack.key===selected);
  return <details onToggle={event=>{
    if(!event.currentTarget.open){select('');setIncludeListen(false);setMessage('');return;}
    perform(async()=>{
      const rows=await Promise.allSettled(keys.map(previewCopy));
      setItems(rows.flatMap(r=>r.status==='fulfilled'?[r.value]:[]));
      setUnavailable(rows.filter(r=>r.status==='rejected').length);
    });
  }}>
    <summary>Copy a guest pack</summary>
    <p className="muted small">Only copy your own packs. The selected title, source text and word choices go to your private account. Audio files stay on this device.</p>
    <label className="input-label">Guest pack
      <select aria-label="Guest pack" value={selected} disabled={busy} onChange={event=>{
        select(event.target.value);setIncludeListen(false);setMessage('');
      }}>
        <option value="">Choose a pack</option>
        {items.map(({pack})=><option key={pack.key} value={pack.key}>{pack.title} · {pack.entries.length} words</option>)}
      </select>
    </label>
    {unavailable>0 && <p role="alert">Some guest packs could not be verified and are unavailable to copy.</p>}
    {item && <>
      {item.companion && <label className="checkbox"><input type="checkbox" checked={includeListen} disabled={busy}
        onChange={event=>setIncludeListen(event.target.checked)}/> Include online video links, text, translations and timing</label>}
      <button className="button secondary" disabled={busy} onClick={()=>perform(async()=>{
        setMessage('');
        const result=await copyPack(database,account,item,includeListen);
        setMessage(result);syncNow();
      })}>Copy to my account</button>
    </>}
    {message && <p role="status">{message}</p>}
  </details>;
}
