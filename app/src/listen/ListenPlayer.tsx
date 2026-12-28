import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bookmark, Clock, Repeat, Search, Video } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import type { Pack } from '../pack';
import { startTuition } from '../db';
import { AudioButton } from '../media';
import { recalledMeanings } from '../study';
import { useStudyDatabase } from '../study-database-context';
import { isCuratedSource, type SourceMap } from '../source-pack';
import { activeCue, lyricImport, lyricsFromSource, parseVideoId, trackSchema, type Candidate, type Companion, type Track } from './model';
import { discoverRecording, readCompanion, saveCompanion } from './cloud';
import { loadYoutube, type Player } from './youtube';
import { recommendedRecording, recordingQuery } from './catalog';
import './listen.css';

function errorMessage(error:unknown) { return error instanceof Error ? error.message : 'Listening setup could not be saved.'; }

export function ListenPlayer({account,pack,onBack,initialQuery}:{account:Session;pack:Pack;onBack:()=>void;initialQuery?:string}) {
  const database=useStudyDatabase();
  const [companion,setCompanion]=useState<Companion>();
  const [map,setMap]=useState<SourceMap>();
  const [query,setQuery]=useState(initialQuery ?? recordingQuery(pack));
  const [link,setLink]=useState('');
  const [region,setRegion]=useState('PT');
  const [results,setResults]=useState<Candidate[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [editing,setEditing]=useState(false);
  const [pending,setPending]=useState(false);
  const [reload,setReload]=useState(0);
  const running=useRef(false);
  const searched=useRef(false);
  const alive=useRef(true);
  useEffect(()=>{
    alive.current=true;
    const controller=new AbortController();
    async function refresh() {
      const cached=await database.listenCompanions.get(pack.id);
      if(controller.signal.aborted)return;
      if(cached){setCompanion(cached);setPending(!!cached.pending);}
      try {
        const remote=cached?.pending&&navigator.onLine ? await saveCompanion(account,database,cached) : await readCompanion(account,database,pack.id,controller.signal);
        if(!controller.signal.aborted){setCompanion(remote);setPending(!navigator.onLine&&!!cached?.pending);}
      } catch(e) {if(!controller.signal.aborted){setError(errorMessage(e));if(!cached)setCompanion({collectionId:pack.id,revision:0,active:null,tracks:[]});}}
    }
    void database.sourceMaps.get(pack.key).then(value=>{if(!controller.signal.aborted)setMap(value);});
    void refresh();
    function foreground(){if(!document.hidden&&!running.current)void refresh();}
    window.addEventListener('online',refresh);document.addEventListener('visibilitychange',foreground);
    return()=>{alive.current=false;controller.abort();window.removeEventListener('online',refresh);document.removeEventListener('visibilitychange',foreground);};
  },[database,account.user.id,pack.key,reload]);
  async function run(action:()=>Promise<void>){
    if(running.current)return;
    running.current=true;setBusy(true);setError('');
    try{await action();}catch(e){if(alive.current)setError(errorMessage(e));}finally{running.current=false;if(alive.current)setBusy(false);}
  }
  async function persist(value:Companion){
    const draft={...value,mutationId:crypto.randomUUID()};
    let result:Companion;
    try { result=await saveCompanion(account,database,draft); } catch(error) { if(alive.current){setCompanion(draft);setPending(true);}throw error; }
    if(alive.current){setCompanion(result);setPending(!navigator.onLine);}
  }
  useEffect(()=>{
    const known=recommendedRecording(pack);
    if(!map || !companion || companion.active || companion.tracks.length || searched.current || !navigator.onLine)return;
    if(!known&&!initialQuery)return;
    searched.current=true;
    void run(async()=>{
      if(known){
        const [candidate]=await discoverRecording(account,'','PT',undefined,known.videoId);
        if(candidate?.eligible&&candidate.videoId===known.videoId){
          await persist({...companion,active:known.videoId,tracks:[{videoId:known.videoId,...lyricsFromSource(map),offsetMs:0}]});
          return;
        }
      }
      setResults(await discoverRecording(account,initialQuery??recordingQuery(pack),'PT'));
    });
  },[companion,initialQuery,map]);
  const track=companion?.tracks.find(track=>track.videoId===companion.active);
  function attach(videoId:string){
    if(!companion)return;
    void run(async()=>{
      const existing=companion.tracks.find(track=>track.videoId===videoId);
      const next=existing??{videoId,...lyricsFromSource(map),offsetMs:0};
      await persist({...companion,active:videoId,tracks:existing?companion.tracks:[...companion.tracks,next]});
      setEditing(false);setResults([]);
    });
  }
  function saveTrack(next:Track){
    if(!companion)return;
    void run(()=>persist({...companion,tracks:companion.tracks.map(item=>item.videoId===next.videoId?trackSchema.parse(next):item)}));
  }
  return <section className="listen-room">
    <div className="listen-heading"><button className="button subtle compact" onClick={onBack}><ArrowLeft size={17}/> Library</button><span>Listen</span></div>
    <h1>{pack.title}</h1>
    {error&&<div className="message error" role="alert">{error} <button className="button subtle compact" onClick={()=>setReload(value=>value+1)}>Retry sync</button>{pending&&<button className="button subtle compact" onClick={()=>void run(async()=>{if(!window.confirm('Discard local listening edits and load the saved cloud version?'))return;await database.listenCompanions.delete(pack.id);setPending(false);setReload(value=>value+1);})}>Load cloud version</button>}</div>}
    {pending&&<p className="small muted">Changes saved on this device. They will sync when connected.</p>}
    {companion&&(!track||editing)&&<section className="panel section-panel listen-setup">
      <h2>{track?'Change recording':'Find a recording'}</h2>
      <form onSubmit={event=>{event.preventDefault();void run(async()=>setResults(await discoverRecording(account,query,region)));}}>
        <label className="input-label">Song title, artist or club<input required maxLength={200} value={query} onChange={event=>setQuery(event.target.value)}/></label>
        <label className="input-label">Country code<input required pattern="[A-Z]{2}" maxLength={2} value={region} onChange={event=>setRegion(event.target.value.toUpperCase())}/></label>
        <p className="muted small">Only this search query and country are sent to YouTube.</p>
        <button className="button primary" disabled={busy}><Search size={16}/> Find on YouTube</button>
      </form>
      {results.length>0&&<div className="listen-results" aria-label="YouTube search results">{results.map(result=><div key={result.videoId} className="listen-result">
        <div><strong>{result.title}</strong><p className="small muted">{result.channel} · YouTube</p>{!result.eligible&&<p className="small">Playback may be restricted.</p>}</div>
        <a href={'https://www.youtube.com/watch?v='+result.videoId} target="_blank" rel="noopener">Preview</a>
        <button className="button secondary compact" disabled={busy||!result.eligible} onClick={()=>attach(result.videoId)}>Use recording</button>
      </div>)}</div>}
      <form onSubmit={event=>{event.preventDefault();try{attach(parseVideoId(link));}catch(e){setError(errorMessage(e));}}}>
        <label className="input-label">Or paste a YouTube video link<input value={link} required onChange={event=>setLink(event.target.value)} placeholder="https://www.youtube.com/watch?v=…"/></label>
        <button className="button secondary" disabled={busy}>Attach recording</button>
      </form>
      {companion.tracks.length>0&&<div className="listen-results"><h3>Previously attached</h3>{companion.tracks.map(item=><button key={item.videoId} className="button secondary compact" disabled={busy} onClick={()=>attach(item.videoId)}>Restore {item.videoId}</button>)}</div>}
      {track&&<button className="button subtle" onClick={()=>setEditing(false)}>Cancel</button>}
    </section>}
    {track&&!editing&&<><div className="listen-tools"><button className="button subtle compact" onClick={()=>setEditing(true)}>Change recording</button><button className="button subtle compact" disabled={busy} onClick={()=>void run(()=>persist({...companion!,active:null}))}>Remove recording</button></div>
      <TrackView key={track.videoId} track={track} map={map} pack={pack} busy={busy} saveTrack={saveTrack} />
    </>}
    {map&&isCuratedSource(map.document)&&!track?.lines.length&&<p className="muted small">This pack has original teaching examples. Add the actual lyrics to follow the recording.</p>}
  </section>;
}

function TrackView({track,map,pack,busy,saveTrack}:{track:Track;map?:SourceMap;pack:Pack;busy:boolean;saveTrack:(track:Track)=>void}){
  const database=useStudyDatabase();
  const mount=useRef<HTMLDivElement>(null);
  const player=useRef<Player | undefined>(undefined);
  const currentLine=useRef<HTMLDivElement>(null);
  const [position,setPosition]=useState(0);
  const [duration,setDuration]=useState(0);
  const [playing,setPlaying]=useState(false);
  const [ready,setReady]=useState(false);
  const [rates,setRates]=useState<number[]>([]);
  const [rate,setRate]=useState(1);
  const [problem,setProblem]=useState('');
  const [retry,setRetry]=useState(0);
  const [loop,setLoop]=useState(false);
  const [blind,setBlind]=useState(false);
  const [revealed,setRevealed]=useState(false);
  const [follow,setFollow]=useState(true);
  const [textEdit,setTextEdit]=useState(false);
  const [lyrics,setLyrics]=useState(track.lines.join('\n'));
  const [timing,setTiming]=useState(false);
  const [draft,setDraft]=useState(track.cues);
  const [selected,setSelected]=useState(0);
  const [word,setWord]=useState<{id:string;term:string;gloss:string}>();
  const [wordSaved,setWordSaved]=useState(false);
  const [wordStatus,setWordStatus]=useState('');
  const wordEntry=pack.entries.find(entry=>entry.id===word?.id);
  useEffect(()=>{
    let live=true;
    if(word)void Promise.all([database.introductions.get(word.id),database.progress.where('entryId').equals(word.id).toArray()]).then(([introduced,states])=>{if(live)setWordStatus(recalledMeanings(states,new Date()).has(word.id)?'Recalled':introduced?'In study':'New word');});
    return()=>{live=false;};
  },[word?.id,database]);
  const cue=activeCue(track,position,duration);
  const cueRef=useRef(cue);
  const lastCue=useRef<number | undefined>(undefined);
  const loopSeek=useRef(0);
  useEffect(()=>{
    let disposed=false;
    setReady(false);setProblem('');
    if(!navigator.onLine){setProblem('Connect to the internet to play this YouTube recording.');return;}
    const holder=document.createElement('div');
    mount.current?.replaceChildren(holder);
    const messages:Record<number,string>={2:'Invalid video.',5:'Video playback failed.',100:'This video is no longer available.',101:'The owner has disabled embedding.',150:'The owner has disabled embedding.',153:'YouTube could not identify this app.'};
    void loadYoutube().then(YT=>{
      if(disposed)return;
      player.current=new YT.Player(holder,{videoId:track.videoId,width:'100%',height:'100%',playerVars:{playsinline:1,controls:1,origin:location.origin},events:{
        onReady:({target})=>{if(disposed)return;player.current=target;setReady(true);setDuration(target.getDuration()*1000);setRates(target.getAvailablePlaybackRates());},
        onStateChange:({target,data})=>{if(disposed)return;setPlaying(data===1);setPosition(target.getCurrentTime()*1000);setDuration(target.getDuration()*1000);setRates(target.getAvailablePlaybackRates());},
        onPlaybackRateChange:({data})=>{if(!disposed)setRate(data);},
        onAutoplayBlocked:()=>{if(!disposed)setProblem('Tap Play in the video to start.');},
        onError:({data})=>{if(!disposed){setProblem(messages[data]??'This recording cannot be played here.');setPlaying(false);}},
      }});
    }).catch(e=>{if(!disposed)setProblem(errorMessage(e));});
    function visibility(){if(document.hidden)player.current?.pauseVideo();}
    document.addEventListener('visibilitychange',visibility);
    const observer=new IntersectionObserver(entries=>{if(!entries[0]?.isIntersecting)player.current?.pauseVideo();},{threshold:.01});
    if(mount.current)observer.observe(mount.current);
    const online=()=>setRetry(n=>n+1);
    window.addEventListener('online',online);
    return()=>{disposed=true;observer.disconnect();window.removeEventListener('online',online);document.removeEventListener('visibilitychange',visibility);player.current?.destroy();player.current=undefined;};
  },[track.videoId,retry]);
  useEffect(()=>{
    if(!ready||!playing)return;
    const timer=window.setInterval(()=>{
      if(document.hidden)return;
      const p=player.current;if(!p)return;
      const time=p.getCurrentTime()*1000, total=p.getDuration()*1000;
      const next=activeCue(track,time,total);
      const previous=cueRef.current;
      if(previous&&next?.line!==previous.line&&(loop||blind)&&performance.now()-loopSeek.current>700){
        loopSeek.current=performance.now();p.seekTo(Math.max(0,previous.startMs+track.offsetMs)/1000,true);
        if(blind&&!loop)p.pauseVideo();
        setRevealed(false);return;
      }
      cueRef.current=next;setPosition(time);setDuration(total);
    },250);
    return()=>clearInterval(timer);
  },[ready,playing,track,loop,blind]);
  useEffect(()=>{if(cue?.line!==lastCue.current){lastCue.current=cue?.line;setRevealed(false);if(follow)currentLine.current?.scrollIntoView({block:'nearest',behavior:'instant'});}},[cue?.line,follow]);
  useEffect(()=>{setDraft(track.cues);setLyrics(track.lines.join('\n'));},[track]);
  function seek(line:number){
    const mark=track.cues.find(item=>item.line===line);
    if(!mark||!ready)return;
    const time=Math.max(0,Math.min(duration||Infinity,mark.startMs+track.offsetMs));
    cueRef.current=mark;player.current?.seekTo(time/1000,true);setPosition(time);setRevealed(false);
  }
  function mark(){
    const timestamp=Math.round((player.current?.getCurrentTime()??0)*1000-track.offsetMs);
    if(timestamp<0||selected>=track.lines.length)return;
    const next=[...draft.filter(c=>c.line!==selected),{line:selected,startMs:timestamp}].sort((a,b)=>a.startMs-b.startMs);
    setDraft(next);setSelected(Math.min(track.lines.length-1,selected+1));
  }
  function renderLine(line:string,index:number){
    const exact=Boolean(map && map.document.segments[index]?.text===line&&!isCuratedSource(map.document));
    const anchors=exact?map!.cards.flatMap(card=>card.anchors.filter(a=>a.segment===index).map(a=>({...a,id:card.sense.id}))):[];
    const fallback=exact?[]:pack.entries.flatMap(entry=>{
      const terms=[...new Set([entry.lemma,...entry.forms])].filter(term=>term.length);
      return terms.flatMap(term=>{
        const normalized=term.toLocaleLowerCase();
        if(pack.entries.some(other=>other.id!==entry.id&&[other.lemma,...other.forms].some(form=>form.toLocaleLowerCase()===normalized)))return [];
        const lower=line.toLocaleLowerCase();
        const matches=[];
        let start=lower.indexOf(normalized);
        while(start>=0){
          if(!/\p{L}/u.test(line[start-1]??'')&&!/\p{L}/u.test(line[start+term.length]??''))matches.push({start,end:start+term.length,id:entry.id});
          start=lower.indexOf(normalized,start+term.length);
        }
        return matches;
      });
    });
    let cursor=0;
    const nodes=[];
    for(const anchor of [...anchors,...fallback].sort((a,b)=>a.start-b.start||b.end-a.end)){
      if(anchor.start<cursor||anchor.end>line.length)continue;
      const entry=pack.entries.find(e=>e.id===anchor.id);if(!entry)continue;
      nodes.push(line.slice(cursor,anchor.start));
      nodes.push(<button key={anchor.start} className="lyric-word" onClick={()=>{player.current?.pauseVideo();setWord({id:entry.id,term:line.slice(anchor.start,anchor.end),gloss:entry.gloss});setWordSaved(false);setWordStatus('');}}>{line.slice(anchor.start,anchor.end)}</button>);
      cursor=anchor.end;
    }
    nodes.push(line.slice(cursor));return nodes;
  }
  return <div className="listen-layout">
    <div className="listen-video-column">
      <div className="listen-video" ref={mount}/>
      <a className="button subtle compact" target="_blank" rel="noopener" href={'https://www.youtube.com/watch?v='+track.videoId}><Video size={18}/> Open on YouTube</a>
      {problem&&<div className="message" role="alert">{problem}<button className="button subtle compact" onClick={()=>setRetry(n=>n+1)}>Retry player</button></div>}
      <div className="listen-tools">
        {rates.length>1&&<label>Speed <select aria-label="Playback speed" value={rate} onChange={e=>player.current?.setPlaybackRate(Number(e.target.value))}>{rates.map(value=><option key={value} value={value}>{value}×</option>)}</select></label>}
        <button className="button secondary compact" disabled={!cue} aria-pressed={loop} onClick={()=>setLoop(!loop)}><Repeat size={16}/> Loop line</button>
        <button className="button secondary compact" disabled={!cue} onClick={()=>cue&&seek(cue.line)}>Replay line</button>{blind&&<button className="button secondary compact" disabled={!ready||!track.cues.some(mark=>mark.line>(cue?.line??-1))} onClick={()=>{const next=track.cues.find(mark=>mark.line>(cue?.line??-1));if(next){seek(next.line);cueRef.current=next;player.current?.playVideo();}}}>Next line</button>}
      </div>
    </div>
    <section className="listen-lyrics panel">
      <div className="listen-tools"><button className="button secondary compact" aria-pressed={!blind} onClick={()=>{setBlind(false);setRevealed(false);}}>Follow</button><button className="button secondary compact" disabled={!track.cues.length} aria-pressed={blind} onClick={()=>{setBlind(true);setRevealed(false);}}>Listen first</button></div>
      <div className="listen-tools"><button className="button subtle compact" onClick={()=>{player.current?.pauseVideo();setTextEdit(!textEdit);}}> {track.lines.length?'Edit lyrics':'Add lyrics'}</button>{track.lines.length>0&&<button disabled={!ready} className="button subtle compact" onClick={()=>{setTiming(!timing);setBlind(false);setSelected(0);setDraft(track.cues);}}><Clock size={16}/> {track.cues.length?'Fix timing':'Sync lines'}</button>}</div>
      {textEdit&&<form className="listen-editor" onSubmit={event=>{event.preventDefault();try{const next=trackSchema.parse({...track,...lyricImport(lyrics)});saveTrack(next);setTextEdit(false);}catch(e){setProblem(errorMessage(e));}}}>
        <label className="input-label">Your lyrics or timed LRC, SRT or WebVTT<textarea rows={8} value={lyrics} onChange={event=>setLyrics(event.target.value)}/></label>
        <input aria-label="Import lyrics file" type="file" accept=".txt,.lrc,.srt,.vtt" onChange={event=>{const file=event.target.files?.[0];if(file&&file.size<=100000)void file.text().then(setLyrics);}}/>
        <button className="button primary" disabled={busy}>Save lyrics</button>
      </form>}
      {timing&&<div className="listen-editor" onKeyDown={event=>{if(event.code==='Space'&&event.target===event.currentTarget){event.preventDefault();mark();}}} tabIndex={0}>
        <label className="input-label">Line to synchronize<select value={selected} onChange={e=>setSelected(Number(e.target.value))}>{track.lines.map((line,index)=><option key={index} value={index}>{index+1}. {line}</option>)}</select></label>
        <p>{track.lines[selected]}</p><p className="muted small">{draft.length} / {track.lines.length} timed</p>
        <div className="listen-tools"><button className="button primary compact" onClick={mark}>Line starts now</button><button className="button secondary compact" onClick={()=>setDraft(draft.filter(c=>c.line!==selected))}>Clear mark</button><button className="button secondary compact" onClick={()=>setSelected(Math.max(0,selected-1))}>Previous</button></div>
        <div className="listen-tools"><button className="button secondary compact" onClick={()=>setDraft(draft.map(c=>c.line===selected?{...c,startMs:Math.max(0,c.startMs-250)}:c))}>−0.25s</button><button className="button secondary compact" onClick={()=>setDraft(draft.map(c=>c.line===selected?{...c,startMs:c.startMs+250}:c))}>+0.25s</button><button className="button primary compact" disabled={busy} onClick={()=>{try{saveTrack(trackSchema.parse({...track,cues:[...draft].sort((a,b)=>a.startMs-b.startMs)}));setTiming(false);}catch(e){setProblem(errorMessage(e));}}}>Save timing</button></div>
        <div className="listen-tools"><button className="button secondary compact" disabled={busy} onClick={()=>saveTrack({...track,offsetMs:Math.max(-60000,track.offsetMs-250)})}>All lines −0.25s</button><button className="button secondary compact" disabled={busy} onClick={()=>saveTrack({...track,offsetMs:Math.min(60000,track.offsetMs+250)})}>All lines +0.25s</button></div>
      </div>}
      {!track.lines.length?<p className="muted">Play the recording, or add your own lyrics to follow along.</p>:!track.cues.length?<p className="muted small">Lyrics are ready to read. Sync lines to follow the recording.</p>:null}
      {word&&<aside className="listen-word"><strong>{word.term}</strong>{wordEntry&&wordEntry.lemma!==word.term&&<p className="muted small">{wordEntry.lemma}</p>}<p>{word.gloss}</p>{wordStatus&&<small>{wordStatus}</small>}{wordEntry&&<AudioButton key={wordEntry.id} sense={wordEntry.id} locale={wordEntry.locale} kind="word" id={wordEntry.media.word_audio} text={wordEntry.lemma} label="Pronunciation" onPlayback={()=>player.current?.pauseVideo()}/>}<button className="button secondary compact" disabled={wordSaved} onClick={()=>void startTuition(word.id,'meaning',database).then(()=>setWordSaved(true)).catch(e=>setProblem(errorMessage(e)))}><Bookmark size={16}/>{wordSaved?'Added to Deep Dive':'Add to Deep Dive'}</button><button className="button subtle compact" onClick={()=>setWord(undefined)}>Close</button></aside>}
      {!follow&&<button className="button secondary compact" onClick={()=>{setFollow(true);currentLine.current?.scrollIntoView({block:'nearest'});}}>Back to current line</button>}
      <div className="listen-lines" onWheel={()=>setFollow(false)} onTouchMove={()=>setFollow(false)}>
        {blind&&!revealed?<div className="listen-line current"><h2>What did you hear?</h2><button className="button primary" onClick={()=>{player.current?.pauseVideo();setRevealed(true);}}>Reveal line</button></div>:track.lines.map((line,index)=>blind&&cue?.line!==index?null:<div key={index} ref={cue?.line===index?currentLine:undefined} className={'listen-line'+(cue?.line===index?' current':'')} aria-current={cue?.line===index?'true':undefined}>
          <button aria-label={'Replay line '+(index+1)} disabled={!track.cues.some(c=>c.line===index)||!ready} className="lyric-seek" onClick={()=>seek(index)}>↪</button><span lang={pack.locale}>{renderLine(line,index)}</span>
        </div>)}
      </div>
    </section>
  </div>;
}
