import type {StudyDatabase} from './db';
import {dayKey,defaultSettings,isListeningSkill,isSelfAssessment,type Review,type Skill} from './study';
import {isTuitionMarker} from './tuition';

type Tally={total:number;correct:number};
const empty=():Tally=>({total:0,correct:0});
export type DaySummary={date:string;count:number;skills:Map<Skill,Tally>;words:Map<string,number>};
export type WordSummary={
  entryId:string; last:Map<Skill,Review>; misses:Map<Skill,Review[]>; failures:Map<Skill,number>;
  tuition:Review[]; transfer?:Review; read:boolean; streak:number; br:Tally; pt:Tally;
  delayed:Tally[]; latest:string;
};
export type HistoryIndex={days:DaySummary[];words:WordSummary[]};
export type IndexState={id:'history';generation:string;zone:string;total:number;cursor?:[string,string];ready:boolean};
function fresh(entryId:string):WordSummary{
  return {entryId,last:new Map(),misses:new Map(),failures:new Map(),tuition:[],read:false,streak:0,
    br:empty(),pt:empty(),delayed:[empty(),empty()],latest:''};
}
function tally(t:Tally,correct:boolean){t.total++;if(correct)t.correct++;}
function order(r:Review){return r.at+'|'+r.id;}
function byTime(a:Review,b:Review){return a.at.localeCompare(b.at)||a.id.localeCompare(b.id);}
function append(word:WordSummary,r:Review){
  word.latest=order(r);
  if(r.tuition) word.tuition.push(r);
  if(isTuitionMarker(r)) return;
  const previous=word.last.get(r.skill);
  const good=r.result==='correct';
  if(previous && r.assisted===false && !r.selfAssessed){
    const gap=Date.parse(r.at)-Date.parse(previous.at);
    if(gap>=7*86400000)tally(word.delayed[0],good);
    if(gap>=30*86400000)tally(word.delayed[1],good);
  }
  word.last.set(r.skill,r);
  if(r.skill==='context' && r.contextKind==='additional')word.transfer??=r;
  if(r.selfAssessed)return;
  if(!good){
    word.failures.set(r.skill,(word.failures.get(r.skill)??0)+1);
    if(!r.tuition)word.misses.set(r.skill,[...(word.misses.get(r.skill)??[]),r].slice(-5));
  }
  if(r.skill==='meaning' && good && !r.assisted)word.read=true;
  if(isListeningSkill(r.skill)){
    const correct=good&&!r.assisted;
    tally(r.skill.endsWith('pt-PT')?word.pt:word.br,correct);
    word.streak=correct?word.streak+1:0;
  }
}

// Called inside the same transaction as the event writes. Only late arrivals
// require replay, scoped to the affected meaning using the entryId index.
async function fold(db:StudyDatabase,rows:Review[],zone:string){
  const words=[...new Set(rows.map(r=>r.entryId))];
  const dates=[...new Set(rows.map(r=>dayKey(new Date(r.at),zone)))];
  const [storedWords,storedDays]=await Promise.all([db.reviewWords.bulkGet(words),db.reviewDays.bulkGet(dates)]);
  const byWord=new Map(words.map((id,i)=>[id,storedWords[i]??fresh(id)]));
  const byDate=new Map<string,DaySummary>(dates.map((date,i)=>[date,storedDays[i]??{date,count:0,words:new Map(),skills:new Map()}]));
  const late=new Set<string>();
  for(const r of rows){
    const w=byWord.get(r.entryId)!;
    if(order(r)<w.latest) late.add(r.entryId);
    else append(w,r);
    if(isTuitionMarker(r))continue;
    const day=byDate.get(dayKey(new Date(r.at),zone))!;
    day.count++;
    day.words.set(r.entryId,(day.words.get(r.entryId)??0)+1);
    if(r.selfAssessed||isSelfAssessment(r.skill))continue;
    const t=day.skills.get(r.skill)??empty();
    tally(t,r.result==='correct');
    day.skills.set(r.skill,t);
  }
  for(const id of late){
    const w=fresh(id);
    for(const row of (await db.reviews.where('entryId').equals(id).toArray()).sort(byTime))append(w,row);
    byWord.set(id,w);
  }
  await db.reviewWords.bulkPut([...byWord.values()]);
  await db.reviewDays.bulkPut([...byDate.values()]);
}

export async function indexNew(db:StudyDatabase,rows:Review[]){
  if(!rows.length)return;
  const state=await db.historyState.get('history');
  if(!state?.ready)return;
  await fold(db,rows.slice().sort(byTime),state.zone);
  await db.historyState.put({...state,total:state.total+rows.length});
}

export async function prepareHistory(db:StudyDatabase,stop=()=>false){
  while(!stop()){
    const done=await db.transaction('rw',[db.reviews,db.reviewDays,db.reviewWords,db.historyState,db.settings],async()=>{
      const zone=(await db.settings.get('settings'))?.value.timezone??defaultSettings.timezone;
      const total=await db.reviews.count();
      let state=await db.historyState.get('history');
      if(!state||state.zone!==zone||state.total!==total){
        await db.reviewDays.clear();await db.reviewWords.clear();
        state={id:'history',generation:crypto.randomUUID(),zone,total,ready:false};
      }
      if(state.ready)return true;
      const index='[at+id]';
      const batch=await (state.cursor?db.reviews.where(index).above(state.cursor):db.reviews.orderBy(index)).limit(4000).toArray();
      if(batch.length)await fold(db,batch,zone);
      const last=batch.at(-1);
      if(last)state.cursor=[last.at,last.id];
      state.ready=batch.length<4000;
      await db.historyState.put(state);
      return state.ready;
    });
    if(done)return;
  }
}

export function evidence(words:WordSummary[]){
  const rows=new Map<string,Review>();
  for(const w of words){
    for(const r of w.last.values())rows.set(r.id,r);
    for(const r of w.tuition)rows.set(r.id,r);
    if(w.transfer)rows.set(w.transfer.id,w.transfer);
    for(const misses of w.misses.values())for(const r of misses)rows.set(r.id,r);
  }
  return [...rows.values()];
}
