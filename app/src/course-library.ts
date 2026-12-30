import {useEffect,useState} from 'react';
import {feedSchema,decodeCourse,type CourseRelease} from './course-feed';
import {publicCourses,resolveCourse} from './public-courses';
import {installPack,compareVersions,type StudyDatabase} from './db';
import {prepareMedia,resources,installResources} from './offline-media';
import type {Pack} from './pack';

const storageKey='lusolex.public-feed.v1';
export function cachedFeed():CourseRelease[]{
  try{return feedSchema.parse(JSON.parse(localStorage.getItem(storageKey)??'null')).courses;}
  catch{return [];}
}

export function availableCourses(feed=cachedFeed()){
  const items:CourseRelease[]=publicCourses.map(item=>({
    id:item.id,title:item.title,cover:item.cover,locale:item.cover?'pt-PT':'pt-BR',
    count:item.ids.length,version:'1.0.0',bytes:0,mediaBytes:0,sha256:'',
  }));
  const all=new Map(items.map(item=>[item.id,item]));
  for(const item of feed) all.set(item.id,item);
  return [...all.values()];
}

export async function downloadCourse(item:CourseRelease,signal?:AbortSignal) {
  if(!item.sha256) return resolveCourse(item.id);
  const response=await fetch(import.meta.env.BASE_URL+'courses/'+item.sha256+'.json',{
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000),
  });
  if(!response.ok) throw new Error('This edition could not be downloaded. Please retry.');
  return decodeCourse(item,await response.arrayBuffer());
}

export async function downloadPinnedCourse(key:string,signal:AbortSignal){
  if(!/^public-[a-z0-9-]{1,72}@\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(key)) throw new Error('Invalid course key');
  if(key.endsWith('@1.0.0')) return resolveCourse(key.split('@')[0]);
  const response=await fetch(import.meta.env.BASE_URL+'courses/'+key+'.json',{
    signal:AbortSignal.any([signal,AbortSignal.timeout(10000)]),
  });
  if(!response.ok)throw new Error('This edition is unavailable.');
  const [item]=feedSchema.parse({schema:1,courses:[await response.json()]}).courses;
  if(item.id+'@'+item.version!==key)throw new Error('Wrong course edition');
  return downloadCourse(item,signal);
}

export function newer(item:CourseRelease,installed:Pack[]){
  return !installed.some(p=>p.id===item.id && compareVersions(p.version,item.version)>=0);
}

export function useCourseFeed(database:StudyDatabase){
  const [feed,setFeed]=useState(cachedFeed);
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    let last=0,running=false;
    async function refresh(){
      if(!navigator.onLine || document.hidden || running || Date.now()-last<900000) return;
      running=true;
      try{
        const response=await fetch(import.meta.env.BASE_URL+'courses/catalog.json',{
          cache:'no-cache',signal:AbortSignal.any([signal,AbortSignal.timeout(6500)]),
        });
        if(!response.ok) return;
        const catalog=feedSchema.parse(await response.json());
        signal.throwIfAborted();
        last=Date.now();
        setFeed(catalog.courses);
        try {localStorage.setItem(storageKey,JSON.stringify(catalog));} catch { /* Optional metadata cache. */ }
        for(const item of catalog.courses){
          signal.throwIfAborted();
          const active=await database.collections.get(item.id);
          // Keep manual rollbacks pinned and old sessions bound to their original release.
          if(!active || !newer(item,await database.packs.where('id').equals(item.id).toArray())) continue;
          try{
            const next=await downloadCourse(item,signal);
            const old=await database.packs.get(active.packKey);
            if(!old || old.kind!=='course') continue;
            const changes=await installResources(database,next);
            for(const hash of resources(old).keys()) changes.delete(hash);
            await prepareMedia(changes,undefined,signal);
            signal.throwIfAborted();
            if((await database.collections.get(item.id))?.packKey===old.key) await installPack(next,[],database);
          }catch{ /* The Library keeps an explicit retry for this edition. */ }
        }
      }catch{ /* Keep the last known catalogue while offline. */ }
      finally{running=false;}
    }
    void refresh();
    const timer=setInterval(refresh,900000);
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('online',refresh);
    return ()=>{controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('online',refresh);};
  },[database]);
  return availableCourses(feed);
}
