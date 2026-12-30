import 'fake-indexeddb/auto';
import {expect,test} from 'vitest';
import {initialize,readStudy,StudyDatabase,updateSettings,startTuition} from './db';
import {mergeStudyHistory,makeBackup} from './backup';
import {prepareHistory} from './history-index';
import {calendarHistory} from './activity';
import {summarizeProgress} from './progress-summary';
import {listeningHistory} from './listening';
import {tuitionCases} from './tuition';
import {defaultSettings,type Review} from './study';

test('summary parity after late reviews, duplicate delivery, manual lessons, timezone and rollback',async()=>{
 const db=new StudyDatabase(crypto.randomUUID());
 const now=new Date('2026-12-30T12:00Z');
 const review=(i:number):Review=>{
   const sessionId=crypto.randomUUID();
   return {id:sessionId+':0',sessionId,entryId:'demo-janela',skill:i%2?'meaning':'listening',
    at:new Date(now.getTime()-i*86400000*16-43260000).toISOString(),
    result:i%3?'correct':'incorrect',answer:'test',assisted:false,rating:i%3?3:1,retention:0.9};
 };
 const rows=Array.from({length:40},(_,i)=>review(i));
 const merge=(reviews:Review[],fail=false)=>db.transaction('rw',[db.reviews,db.reviewDays,db.reviewWords,db.historyState,db.progress,db.introductions],async()=>{
   await mergeStudyHistory(db,{reviews,introductions:[],seeds:[]});
   if(fail)throw new Error('rollback');
 });
 try{
   await initialize(db);
   await merge(rows.slice(0,20));
   await prepareHistory(db);
   await merge(rows);
   await merge(rows);
   await expect(merge([review(52)],true)).rejects.toThrow('rollback');
   await startTuition('demo-janela','meaning',db,now,true);
   const before=await db.progress.toArray();
   for(const timezone of ['Europe/Lisbon','America/Sao_Paulo']){
     await updateSettings({...defaultSettings,timezone},db);
     await prepareHistory(db);
     const full=await readStudy(db);
     const compact=await readStudy(db,true);
     expect(compact.history?.days.reduce((n,d)=>n+d.count,0)).toBe(40);
     expect(compact.reviews.length).toBeLessThan(40);
     expect(summarizeProgress(compact,now,true)).toEqual(summarizeProgress(full,now,true));
     expect(tuitionCases(compact,now,true)).toEqual(tuitionCases(full,now,true));
     expect(listeningHistory(compact.reviews,compact.history)).toEqual(listeningHistory(full.reviews));
     const days=(s:typeof full)=>calendarHistory(s.reviews,s.introductions,s.config,now,'Answers',s.history).counts;
     expect(days(compact)).toEqual(days(full));
     expect((await makeBackup(db)).reviews.length).toBe(41);
     expect(await db.progress.toArray()).toEqual(before);
   }
 }finally{await db.delete();}
});
