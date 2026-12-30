import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { StudyDatabase, initialize, readStudy, recordTuition, startTuition, submitAnswer, useCardHint, advanceSession, startSession } from './db';
import { makeBackup, mergeStudyHistory, previewBackup } from './backup';
import { tuitionCases, tuitionGuidance, tuitionGuidedPrompt, tuitionStageNumber } from './tuition';
import { activityHistory } from './activity';
import { syncStudy, type Exchange } from './cloud-sync';
import type { CloudOperation } from './db';

it('requires an explicit save, persists guidance, restarts on a miss, and confirms delayed retention across devices', async () => {
  const a = new StudyDatabase(crypto.randomUUID(), 'account');
  const b = new StudyDatabase(crypto.randomUUID(), 'account');
  const initial = new Date('2026-03-10T12:00:00Z');
  const at = (hours: number) => new Date(initial.getTime() + hours * 3600000);
  try {
    await initialize(a); await initialize(b);
    const reviews = [0,1,2].map(n => { const sessionId = crypto.randomUUID(); return {id: sessionId+':0',sessionId,entryId:'demo-janela',skill:'meaning' as const,at:at(n).toISOString(),answer:'door',result:'incorrect' as const,rating:Rating.Again as const,retention:.9}; });
    await a.transaction('rw', [a.reviews,a.introductions,a.progress,a.outbox,a.historyState,a.reviewWords,a.reviewDays], async () => mergeStudyHistory(a,{reviews,introductions:[],seeds:[]},true));
    const events: (CloudOperation & {sequence:number})[] = [];
    const exchange: Exchange = async (after,pending) => {
      for (const op of pending) if (!events.some(event => event.id === op.id)) events.push({...op,sequence:events.length+1});
      return {changes:events.slice(after),sessions:[]};
    };
    const current = async (db = a, date = at(3)) => tuitionCases(await readStudy(db),date)[0];
    expect(await current()).toBeUndefined();
    await startTuition('demo-janela','meaning',a,at(2.5));
    expect((await current()).stage).toBe('diagnose');
    const step = async (stage: Parameters<typeof recordTuition>[2], answer: string, hour: number, db = a) => {
      const item = await current(db, at(hour));
      expect(await recordTuition(item.key,item.previous,stage,answer,false,db,at(hour))).toBe(true);
    };
    await step('diagnose','',3); expect((await current()).stage).toBe('explain');
    await step('explain','',3.1); expect((await current()).stage).toBe('guide');
    await step('guided-choice','window',3.2);
    expect((await current()).stage).toBe('guide-context');
    await step('guided','janela',3.3); expect((await current()).stage).toBe('first');
    await step('first','door',4); expect((await current()).stage).toBe('explain');
    expect((await current()).retries).toBe(1);
    expect(tuitionStageNumber((await current()).stage)).toBe(2);
    const word = (await current()).entry;
    expect(tuitionGuidance(word,'meaning',0).text).not.toBe(tuitionGuidance(word,'meaning',1).text);
    await step('explain','',5); await step('guided-choice','window',5.1);
    const contextual = tuitionGuidedPrompt(await current(a,at(5.2)));
    await step('guided',contextual.answers[0],5.2);
    await step('first','window',6);
    await syncStudy(a,exchange); await syncStudy(b,exchange);
    expect((await current(b)).stage).toBe('interlude');
    const connection = tuitionGuidedPrompt(await current(b,at(7)));
    await step('interlude',connection.answers[0],7,b); await step('second','janela',8,b);
    const snapshot = await readStudy(b);
    expect(activityHistory(snapshot.reviews,snapshot.config,at(8)).count('2026-03-10')).toBe(6);
    expect((await current(b,at(8))).stage).toBe('waiting-day');
    expect(previewBackup(await makeBackup(b)).reviews).toHaveLength(15);
    await step('day','window',32,b); expect((await current(b,at(32))).stage).toBe('waiting-week');
    await step('week','window',32+168,b); expect((await current(b,at(200))).stage).toBe('waiting-month');
    await step('month','window',200+720,b); expect((await current(b,at(920))).stage).toBe('established');
    await syncStudy(b,exchange); await syncStudy(a,exchange);
    expect((await current(a,at(920))).stage).toBe('established');
  } finally { await a.delete(); await b.delete(); }
});

it('reconstructs the deepest synchronized lesson branch even when event timestamps tie', async () => {
  const database = new StudyDatabase(crypto.randomUUID(), 'account');
  try {
    await initialize(database);
    const snapshot = await readStudy(database);
    const at = new Date('2026-03-10T12:00:00Z').toISOString();
    const event = (id: string, tuition: Parameters<typeof recordTuition>[2], previous?: string) => ({
      id, sessionId: id, entryId: 'demo-janela', skill: 'meaning' as const, at, answer: tuition === 'start' ? 'manual-v2' : '', result: 'correct' as const,
      rating: Rating.Hard as const, retention: .9, assisted: true, tuition, tuitionPrevious: previous,
    });
    const events = [event('z','start'),event('y','diagnose','z'),event('x','explain','y'),
      event('a','diagnose','z'),event('b','explain','a'),event('c','guided-choice','b')];
    const state = { ...snapshot, tuitionEvents: events };
    const item = tuitionCases(state,new Date(at))[0]!;
    expect(item.stage).toBe('guide-context');
    expect(item.previous).toBe('c');
    expect(tuitionCases({...state,tuitionEvents:[...events].reverse()},new Date(at))[0]!.previous).toBe('c');
  } finally { await database.delete(); }
});

it('limits hinted recall to Hard and clears help on the next prompt', async () => {
  const db = new StudyDatabase(crypto.randomUUID());
  try {
    await initialize(db);
    const pack = (await readStudy(db)).packs[0];
    await startSession(pack.key,'learn',false,new Date(),db);
    const {sessionId} = (await readStudy(db)).sessions[0];
    for (let cursor = 0; cursor < 3; cursor++) await advanceSession(sessionId,cursor,{},new Date(),db);
    await useCardHint(sessionId,3,db);
    await submitAnswer(sessionId,3,'window',new Date(),db);
    expect((await readStudy(db)).sessions[0].feedback).toMatchObject({result:'correct',assisted:true,rating:Rating.Hard});
    await advanceSession(sessionId,3,{rating:Rating.Easy},new Date(),db);
    const state = await readStudy(db);
    expect(state.sessions[0].hintLevel).toBeUndefined();
    expect(state.reviews[0].rating).toBe(Rating.Hard);
  } finally { await db.delete(); }
});

it('keeps a comparison-originated Deep Dive focused on the original expression and scores its native skill', async () => {
  const db = new StudyDatabase(crypto.randomUUID());
  try {
    await initialize(db);
    const now = new Date();
    await startTuition('demo-xicara', 'production', db, now);
    const current = async () => tuitionCases(await readStudy(db), now)[0]!;
    const step = async (stage: Parameters<typeof recordTuition>[2], answer = '') => {
      const item = await current();
      expect(await recordTuition(item.key, item.previous, stage, answer, false, db, now)).toBe(true);
    };
    const item = await current();
    expect(item.skill).toBe('production'); // Retain the identity of the synchronized lesson.
    const { tuitionPrompt } = await import('./tuition');
    const { makePrompt } = await import('./study');
    expect(makePrompt(item.entry, 'production', item.pack).answers).toContain('chávena');
    for (const stage of ['guide', 'first', 'day', 'week', 'month'] as const) {
      expect(tuitionPrompt({ ...item, stage }).answers).toContain('xícara');
      expect(tuitionPrompt({ ...item, stage }).answers).not.toContain('chávena');
    }
    await step('diagnose');
    await step('explain');
    await step('guided-choice', 'xícara');
    await step('guided', tuitionGuidedPrompt(await current()).answers[0]);
    await step('first', 'xícara');
    expect((await current()).stage).toBe('interlude');
    const recall = (await readStudy(db)).reviews.find(review => review.tuition === 'first');
    expect(recall).toMatchObject({ skill: 'production-native', result: 'correct' });
  } finally { await db.delete(); }
});
