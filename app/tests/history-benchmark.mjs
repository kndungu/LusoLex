import {createServer} from 'vite';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});
await server.listen();
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.LUSOLEX_CHROME});
  const page=await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]+'pack-catalog.json');
  const results=await page.evaluate(async()=>{
    const {StudyDatabase,initialize,readStudy}=await import('/src/db.ts');
    const {prepareHistory}=await import('/src/history-index.ts');
    const {calendarHistory}=await import('/src/activity.ts');
    const db=new StudyDatabase('isolated-benchmark');
    await initialize(db);
    const total=200000;
    const start=Date.UTC(2020,0,1);
    for(let i=0;i<total;i+=4000){
      const rows=Array.from({length:4000},(_,j)=>{
        const k=i+j;
        return {id:'row-'+k,sessionId:'session-'+Math.floor(k/100),entryId:'word-'+(k%1000),skill:Math.floor(k/1000)%2?'meaning':'listening',
          result:k%11?'correct':'incorrect',answer:'sample',rating:k%11?3:1,assisted:false,retention:0.9,at:new Date(start+k*864000).toISOString()};
      });
      await db.reviews.bulkAdd(rows);
    }
    const begin=performance.now();
    const before=await readStudy(db);
    const raw=performance.now()-begin;
    let attempts=0;
    const migration=performance.now();
    await prepareHistory(db,()=>attempts++===3);
    const checkpoint=await db.historyState.get('history');
    db.close();await db.open();
    await prepareHistory(db);
    const indexed=performance.now();
    const after=await readStudy(db,true);
    const end=performance.now();
    const calendar=calendarHistory(after.reviews,after.introductions,after.config,new Date('2027-01-01'),'Answers',after.history);
    const count=calendar.totals('2019-01-01','2027-01-02').total;
    const calendarMs=performance.now()-end;
    await db.delete();
    return {events:before.reviews.length,count,resumed:!!checkpoint?.cursor&&!checkpoint.ready,rawReadMs:Math.round(raw),
      indexMs:Math.round(indexed-migration),indexedReadMs:Math.round(end-indexed),calendarMs:Math.round(calendarMs),retainedEvidence:after.reviews.length};
  });
  console.log(results);
  assert.equal(results.events,200000);assert.equal(results.count,results.events);assert.ok(results.resumed);
  assert.ok(results.retainedEvidence<20000);
}finally{await browser?.close();await server.close();}
