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
    const revision=imported.cloudState!.guestRevision;
    await db.introductions.add({entryId:starter.entries[1].id,introducedAt:new Date().toISOString()});
    await expect(bringLocalProgress(account,null,revision)).rejects.toThrow('Guest progress changed');
    await bringLocalProgress(account);
    expect(await account.introductions.count()).toBe(1);
    expect((await readStudy(account)).config.dailyNew).toBe(17);
    const updated=await account.outbox.count();
    await bringLocalProgress(account);
    expect(await account.outbox.count()).toBe(updated);
  }finally{await account.delete();await db.delete();}
});

import { guestLexicon,saveGuestSource } from './guest-source';
import { automaticSourcePicks,buildSourceSelection,importSource,sourceCandidates } from './source-pack';
import { makeBackup,restoreBackup } from './backup';
import { saveCompanion,readCompanion } from './listen/cloud';

test('private text and listening metadata round-trip by opt-in only, never into a cloud profile',async()=>{
  const local=new StudyDatabase(crypto.randomUUID());
  const restored=new StudyDatabase(crypto.randomUUID());
  const account=new StudyDatabase(crypto.randomUUID(),'account');
  try{
    await Promise.all([local,restored,account].map(database=>initialize(database)));
    const document=importSource('song','Água, casa, rua, escola.');
    const candidates=sourceCandidates(document,await guestLexicon('pt-PT'),'pt-PT');
    const cards=await buildSourceSelection(document,candidates,automaticSourcePicks(candidates).picks,'pt-PT');
    const id='source-'+'a'.repeat(64);
    const pack=await saveGuestSource(local,'Local example','pt-PT',document,cards,id);
    expect(pack.entries).toHaveLength(4);
    for(const entry of pack.entries) expect(missingCardRequirements(entry,pack)).toEqual([]);
    await saveCompanion(undefined,local,{collectionId:id,active:null,revision:0,tracks:[],
      sourceTiming:{hash:pack.sourceHash!,offsetMs:120,cues:[{line:0,startMs:100}]}});
    expect(JSON.stringify(await makeBackup(local))).not.toContain('Água, casa');
    const backup=JSON.parse(JSON.stringify(await makeBackup(local,true)));
    await expect(restoreBackup(backup,false,account)).rejects.toThrow('Sign out');
    expect(await account.sourceMaps.count()).toBe(0);
    await restoreBackup(backup,false,restored);
    await restoreBackup(backup,false,restored);
    expect((await restored.sourceMaps.get(pack.key))?.document).toEqual(document);
    expect((await readCompanion(undefined,restored,id)).sourceTiming?.offsetMs).toBe(120);
    expect(await restored.outbox.count()).toBe(0);
  }finally{await Promise.all([local,restored,account].map(database=>database.delete()));}
});

import { sessionMedia, reservedMedia,installResources } from './offline-media';
import { startSession } from './db';
test('storage modes bound new downloads and protect the release used by a suspended session',async()=>{
  const local=new StudyDatabase(crypto.randomUUID());
  try{
    await initialize(local);
    await installPack(starter,[],local);
    await updateSettings({...defaultSettings,dailyNew:2},local);
    expect(await installResources(local,starter)).toEqual(resources(starter,starter.entries.slice(0,6)));
    const snapshot=await readStudy(local);
    expect(upcomingMedia(snapshot,starter,Date.now(),{[starter.id]:'demand'}).size).toBe(0);
    expect(upcomingMedia(snapshot,starter,Date.now(),{[starter.id]:'full'})).toEqual(resources(starter));
    expect(await startSession(starter.key,'learn',false,new Date(),local)).toBe(true);
    const update={...starter,key:starter.id+'@1.0.2',version:'1.0.2',entries:starter.entries.slice(12)};
    await installPack(update,[],local);
    const active=await readStudy(local);
    expect(active.sessions[0].packKey).toBe(starter.key);
    const pinned=sessionMedia(active);
    expect(pinned.size).toBeGreaterThan(0);
    expect(reservedMedia(active,{},starter.id)).toEqual(new Set(pinned.keys()));
  }finally{await local.delete();}
});

import { selections,expandSelection } from './course-expansion';
import { portugueseCore } from './portuguese-core';
test('all public selections coexist and preserve identity independently of audio locale',async()=>{
  const canonical = new Map(portugueseCore.map(e=>[e.id,e.locale]));
  const expected = new Map([['public-mundo',30],['public-marcha',58],['public-vitoria',38],['public-cidade',120],['public-foundations',30]]);
  for(const {id} of selections) {
    const {entries,pending}=await expandSelection(id);
    expect(entries.length+pending.length).toBe(expected.get(id));
    for(const entry of entries) {
      expect(missingCardRequirements(entry,{kind:'course'})).toEqual([]);
      expect(canonical.get(entry.id)??entry.locale,entry.id).toBe(entry.locale);
      canonical.set(entry.id,entry.locale);
    }
    for(const {missing} of pending)expect(missing.every(kind=>kind==='word-audio'||kind==='example-audio')).toBe(true);
  }
});

import {portableCompanion} from './guest-pack-copy';
test('the optional Listen copy excludes local tracks, their hashes and device revisions',()=>{
  const base={collectionId:'source-'+'1'.repeat(64),revision:4,active:'aaaaaaaaaaa'};
  const track={videoId:base.active,lines:['Example'],cues:[],offsetMs:0,localHash:'a'.repeat(64)};
  expect(portableCompanion({...base,tracks:[track]})).toBeUndefined();
  const copy=portableCompanion({...base,tracks:[track,{...track,localHash:undefined,videoId:'bbbbbbbbbbb'}]});
  expect(copy?.revision).toBe(0);
  expect(copy?.active).toBeNull();
  expect(copy?.tracks.map(t=>t.videoId)).toEqual(['bbbbbbbbbbb']);
  expect(JSON.stringify(copy)).not.toContain('localHash');
});
