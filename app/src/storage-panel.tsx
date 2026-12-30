import {useEffect,useState} from 'react';
import {HardDrive} from 'lucide-react';
import type {StudySnapshot} from './db';
import type {Pack} from './pack';
import {useStudyDatabase} from './study-database-context';
import {changeMode,mediaCacheName,modesFor,prepareMedia,removeDownload,resources,type Mode} from './offline-media';

const size=(bytes:number)=>bytes<1000000?Math.round(bytes/1000)+' KB':(bytes/1000000).toFixed(1)+' MB';
async function inventory(){
  const cache=await caches.open(mediaCacheName);
  const files=new Map<string,number>();
  let audio=0,images=0;
  for(const key of await cache.keys()){
    const match=/\/([a-f0-9]{64})\.(mp3|webp)$/.exec(key.url);
    if(!match) continue;
    const response=await cache.match(key);
    if(!response) continue;
    const bytes=Number(response.headers.get('Content-Length')) || (await response.blob()).size;
    files.set(match[1],bytes);
    if(match[2]==='mp3') audio+=bytes; else images+=bytes;
  }
  return {files,audio,images};
}

export function StoragePanel({snapshot}:{snapshot:StudySnapshot}){
  const [open,setOpen]=useState(false);
  return <details className="panel settings-tools" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><HardDrive size={19}/> Offline storage</summary>
    {open && <Downloads snapshot={snapshot}/>}
  </details>;
}

function Downloads({snapshot}:{snapshot:StudySnapshot}){
  const {name}=useStudyDatabase();
  const [stats,setStats]=useState<Awaited<ReturnType<typeof inventory>>>();
  const [revision,refresh]=useState(0);
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const modes=modesFor(name);
  useEffect(()=>{
    let active=true;
    inventory().then(result=>{if(active)setStats(result);}).catch(()=>{
      if(active)setError('Offline storage is unavailable in this browser.');
    });
    return ()=>{active=false;};
  },[revision]);
  async function apply(pack:Pack,mode:Mode,clear=false){
    setBusy(true);setError('');setStatus('');
    try{
      if(clear){
        await removeDownload(snapshot,name,pack);
        setStatus('Removed unshared downloads. This collection now loads on demand.');
      }else{
        if(mode==='full') await prepareMedia(resources(pack),n=>setStatus('Checking files · '+n));
        changeMode(name,pack.id,mode);
        setStatus(mode==='full'?'Word audio, sentence audio and illustrations verified.':'');
      }
    }catch{
      setStatus('');
      setError('Could not finish. Check your connection and free space, then retry. Study progress is safe.');
    }finally{setBusy(false);refresh(n=>n+1);}
  }
  return <section className="section-panel downloads">
    <h3>Shared learning media</h3>
    {stats && <>
      <strong className="download-total">{size(stats.audio+stats.images)}</strong>
      <div className="download-meter" aria-hidden="true"><span style={{width:(100*stats.audio/Math.max(1,stats.audio+stats.images))+'%'}}/></div>
      <div className="download-labels"><span>Audio · {size(stats.audio)}</span><span>Images · {size(stats.images)}</span></div>
    </>}
    <p className="muted small">Shared files count once. This excludes the app, private recordings and imported files. Automatic prepares upcoming reviews and two extra days of new words. On demand only loads media as you use it.</p>
    {error && <p className="message error" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {!stats && !error && <p role="status">Measuring downloads…</p>}
    {stats && snapshot.packs.map(pack=>{
      const files=resources(pack);
      if(!files.size) return null;
      const present=[...files.keys()].filter(hash=>stats.files.has(hash));
      const bytes=present.reduce((sum,key)=>sum+(stats.files.get(key)??0),0);
      const mode=modes[pack.id]??'auto';
      return <div key={pack.key} className="download-pack">
        <strong>{pack.title}</strong>
        <span className="small muted">{present.length} of {files.size} files · {size(bytes)}</span>
        <progress value={present.length} max={files.size} aria-label={'Downloaded files for '+pack.title}/>
        <select aria-label={'Downloads for '+pack.title} value={mode} disabled={busy}
          onChange={event=>void apply(pack,event.target.value as Mode)}>
          <option value="auto">Automatic</option>
          <option value="full">Keep all learning media</option>
          <option value="demand">On demand</option>
        </select>
        <div className="button-group">
          <button type="button" className="button secondary compact" disabled={busy}
            onClick={()=>void apply(pack,'full')}>{mode==='full'?'Verify and repair':'Download all'}</button>
          <button type="button" className="button subtle compact" disabled={busy||!present.length}
            onClick={()=>void apply(pack,'demand',true)}>Clear downloads</button>
        </div>
      </div>;
    })}
    <p className="muted small">Clearing switches a collection to on demand. Files needed by other automatic or downloaded collections and unfinished sessions stay here. Your progress is always kept.</p>
    <button type="button" className="button subtle compact" disabled={busy} onClick={()=>refresh(n=>n+1)}>Refresh usage</button>
  </section>;
}
