import { saveListeningPosition,type ListeningPosition } from './db';
import { useStudyDatabase } from './study-database-context';
import { useState } from 'react';
import { AudioButton } from './media';
import type { Pack } from './pack';
import { isStudyReady } from './study';

export function CourseListening({packs,focus,profile,positions}:{positions?:Record<string,ListeningPosition>;packs:Pack[];focus?:string;profile:string}) {
  const available=packs.filter(p=>p.kind==='course' && p.entries.some(e=>isStudyReady(e,p)));
  const [selected,select]=useState<string>();
  const pack=available.find(p=>p.id===(selected??focus)) ?? available[0];
  if(!pack) return null;
  return <section className="panel course-listen" aria-label="Listen to examples">
    <h2>Listen to sentences</h2>
    {available.length>1 ? <select aria-label="Listening collection" value={pack.id} onChange={event=>select(event.target.value)}>
      {available.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
    </select> : <strong>{pack.title}</strong>}
    <Track remote={positions?.[pack.id]?.sense} key={pack.key} pack={pack} storageKey={'lusolex.listen.'+profile+'.'+pack.id}/>
  </section>;
}

function Track({pack,storageKey,remote}:{pack:Pack;storageKey:string;remote?:string}) {
  const database=useStudyDatabase();
  const entries=pack.entries.filter(e=>isStudyReady(e,pack));
  const [local]=useState(()=>{try{return localStorage.getItem(storageKey);}catch{return null;}});
  // A background sync must not change the sentence while the learner is listening.
  const [chosen,choose]=useState<string>();
  const [failed,setFailed]=useState(false);
  const index=Math.max(0,entries.findIndex(e=>e.id===(chosen??remote??local)));
  const entry=entries[index];
  const example=entry.example!;
  function move(next:number){
    const sense=entries[next].id;
    choose(sense);
    setFailed(false);
    try {localStorage.setItem(storageKey,sense);} catch {if(!database.account)setFailed(true);}
    void saveListeningPosition(database,pack.id,sense).catch(()=>setFailed(true));
  }
  return <>
    {failed && <p role="alert">Couldn’t save your listening position.</p>}
    <progress aria-label="Sentence position" value={index+1} max={entries.length}/>
    <div key={entry.id}>
      <div onClickCapture={()=>choose(entry.id)}><AudioButton sense={entry.id} locale={pack.sourceAudioLocales?.[entry.id]??entry.locale} kind="example" repeatable
        id={entry.media.example_audio} text={example.sentence} label="Play sentence"/></div>
      <p lang="pt">{example.sentence}</p>
      <details><summary>Translation</summary><p>{example.translation}</p></details>
    </div>
    <div className="button-group">
      <button className="button subtle compact" disabled={!index} onClick={()=>move(index-1)}>Previous</button>
      <span>{index+1} / {entries.length}</span>
      <button className="button secondary compact" onClick={()=>move((index+1)%entries.length)}>{index+1===entries.length?'Restart':'Next'}</button>
    </div>
  </>;
}
