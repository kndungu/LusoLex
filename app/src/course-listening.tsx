import { useState } from 'react';
import { AudioButton } from './media';
import type { Pack } from './pack';
import { isStudyReady } from './study';

export function CourseListening({packs,focus,profile}:{packs:Pack[];focus?:string;profile:string}) {
  const available=packs.filter(p=>p.kind==='course' && p.entries.some(e=>isStudyReady(e,p)));
  const [selected,select]=useState(focus);
  const pack=available.find(p=>p.id===selected) ?? available[0];
  if(!pack) return null;
  return <section className="panel course-listen" aria-label="Listen to examples">
    <h2>Listen to sentences</h2>
    {available.length>1 ? <select aria-label="Listening collection" value={pack.id} onChange={event=>select(event.target.value)}>
      {available.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
    </select> : <strong>{pack.title}</strong>}
    <Track key={pack.key} pack={pack} storageKey={'lusolex.listen.'+profile+'.'+pack.id}/>
  </section>;
}

function Track({pack,storageKey}:{pack:Pack;storageKey:string}) {
  const entries=pack.entries.filter(e=>isStudyReady(e,pack));
  const [index,setIndex]=useState(()=>{
    try {return Math.max(0,entries.findIndex(e=>e.id===localStorage.getItem(storageKey)));} catch {return 0;}
  });
  const entry=entries[index];
  const example=entry.example!;
  function move(next:number){
    setIndex(next);
    try {localStorage.setItem(storageKey,entries[next].id);} catch { /* Continue without saving position. */ }
  }
  return <>
    <progress aria-label="Sentence position" value={index+1} max={entries.length}/>
    <div key={entry.id}>
      <AudioButton sense={entry.id} locale={pack.sourceAudioLocales?.[entry.id]??entry.locale} kind="example" repeatable
        id={entry.media.example_audio} text={example.sentence} label="Play sentence"/>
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
