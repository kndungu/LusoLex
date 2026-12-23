import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { StudyDatabase, initialize, readStudy, recordTuition } from './db';
import { makeBackup, mergeStudyHistory, previewBackup } from './backup';
import { tuitionCases } from './tuition';
import { activityHistory } from './activity';
import { syncStudy, type Exchange } from './cloud-sync';
import type { CloudOperation } from './db';

it('interrupts at the threshold, persists guidance, restarts on a miss, and confirms delayed retention across devices', async () => {
  const a = new StudyDatabase(crypto.randomUUID(), 'account');
  const b = new StudyDatabase(crypto.randomUUID(), 'account');
  const initial = new Date('2026-03-10T12:00:00Z');
  const at = (hours: number) => new Date(initial.getTime() + hours * 3600000);
  try {
    await initialize(a); await initialize(b);
    const reviews = [0,1,2].map(n => { const sessionId = crypto.randomUUID(); return {id: sessionId+':0',sessionId,entryId:'demo-janela',skill:'meaning' as const,at:at(n).toISOString(),answer:'door',result:'incorrect' as const,rating:Rating.Again as const,retention:.9}; });
    await a.transaction('rw', a.reviews,a.introductions,a.progress,a.outbox, async () => mergeStudyHistory(a,{reviews,introductions:[],seeds:[]},true));
    const events: (CloudOperation & {sequence:number})[] = [];
    const exchange: Exchange = async (after,pending) => {
      for (const op of pending) if (!events.some(event => event.id === op.id)) events.push({...op,sequence:events.length+1});
      return {changes:events.slice(after),sessions:[]};
    };
    const current = async (db = a, date = at(3)) => tuitionCases(await readStudy(db),date)[0];
    expect((await current()).stage).toBe('explain');
    const step = async (stage: Parameters<typeof recordTuition>[2], answer: string, hour: number, db = a) => {
      const item = await current(db, at(hour));
      expect(await recordTuition(item.key,item.previous,stage,answer,false,db,at(hour))).toBe(true);
    };
    await step('guided','',3); expect((await current()).stage).toBe('first');
    await step('first','door',4); expect((await current()).stage).toBe('explain');
    await step('guided','',5); await step('first','window',6);
    await syncStudy(a,exchange); await syncStudy(b,exchange);
    expect((await current(b)).stage).toBe('interlude');
    await step('interlude','',7,b); await step('second','window',8,b);
    const snapshot = await readStudy(b);
    expect(activityHistory(snapshot.reviews,snapshot.config,at(8)).count('2026-03-10')).toBe(6);
    expect((await current(b,at(8))).stage).toBe('waiting-day');
    expect(previewBackup(await makeBackup(b)).reviews).toHaveLength(9);
    await step('day','window',32,b); expect((await current(b,at(32))).stage).toBe('waiting-week');
    await step('week','window',32+168,b); expect((await current(b,at(200))).stage).toBe('established');
    await syncStudy(b,exchange); await syncStudy(a,exchange);
    expect((await current(a,at(200))).stage).toBe('established');
  } finally { await a.delete(); await b.delete(); }
});
