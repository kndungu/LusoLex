import 'fake-indexeddb/auto';
import { expect,test } from 'vitest';
import { starter, publicCourses,resolveCourse } from './public-courses';
import { missingCardRequirements } from './card-readiness';
import { sentenceWords } from './sentence-practice';
test('public courses contain unique ready senses with recorded examples',async()=>{
 expect(starter.entries).toHaveLength(30);
 expect(starter.entries.slice(0,10).filter(e=>sentenceWords(e.example!.sentence).length).length).toBeGreaterThanOrEqual(3);
 for(const item of publicCourses){
  const pack=await resolveCourse(item.id);
  expect(new Set(item.ids).size).toBe(pack.entries.length);
  for(const entry of pack.entries)expect(missingCardRequirements(entry,pack),entry.id).toEqual([]);
 }
});

import { db, StudyDatabase, initialize, installPack, readStudy, selectCloudCollection, updateSettings } from './db';
import { resources, upcomingMedia } from './offline-media';
import { bringLocalProgress } from './cloud-account';
import { defaultSettings } from './study';

test('guest buffer is bounded and migration preserves existing account preferences and selection',async()=>{
  const account=new StudyDatabase(crypto.randomUUID(),'account');
  try{
    await initialize(db);
    await initialize(account);
    await installPack(starter,[],db);
    const mundo=await resolveCourse('public-mundo');
    await installPack(mundo,[],db);
    const snapshot=await readStudy(db);
    expect(upcomingMedia(snapshot,starter,Date.now())).toEqual(resources(starter));
    expect(snapshot.packs.find(p=>p.id===mundo.id)?.sourceAudioLocales?.['cdd-br-meu']).toBe('pt-PT');
    await updateSettings({...defaultSettings,dailyNew:17},account);
    await selectCloudCollection(account,'existing');
    await account.cloudState.update('sync',{cursor:12});
    await bringLocalProgress(account,mundo.id);
    const imported=await readStudy(account);
    expect(imported.config.dailyNew).toBe(17);
    expect(imported.cloudState?.selection).toBe('existing');
    expect(imported.cloudState?.enrolled).toEqual(expect.arrayContaining([starter.id,mundo.id]));
    const count=await account.outbox.count();
    await bringLocalProgress(account,mundo.id);
    expect(await account.outbox.count()).toBe(count);
  }finally{await account.delete();await db.delete();}
});
