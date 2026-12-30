import { useEffect } from 'react';

// Warm optional offline media independently of service worker installation.
// Keep an exact version marker only when all assets were fetched successfully.
export function useOfflineMedia() {
  useEffect(()=>{
    const controller=new AbortController();
    let warming=false;
    async function warm(){
      if(warming||!navigator.onLine || !navigator.serviceWorker?.controller || document.hidden)return;
      warming=true;
      try{
        const base=import.meta.env.BASE_URL;
        const response=await fetch(base+'shared-media/offline-index.json',{signal:controller.signal,cache:'no-store'});
        if(!response.ok)return;
        const index=await response.json() as {version:string;files:string[]};
        if(!index.version || !Array.isArray(index.files) || localStorage.getItem('lusolex.offline-media')===index.version)return;
        const queue=index.files.filter(path=>/^shared-media\/[a-z0-9-]+\.(webp|json)$/.test(path));
        let failed=false;
        const work=async()=>{while(queue.length&&!controller.signal.aborted){
          const path=queue.shift()!;
          try {const response=await fetch(base+path,{signal:controller.signal});if(!response.ok)failed=true;else await response.arrayBuffer();}
          catch {failed=true;}
        }};
        await Promise.all([work(),work(),work()]);
        if(!failed&&!controller.signal.aborted)localStorage.setItem('lusolex.offline-media',index.version);
      }catch{/* Media downloads never block the app. */}finally{warming=false;}
    }
    const timer=window.setTimeout(warm,1800);
    window.addEventListener('online',warm);
    navigator.serviceWorker?.addEventListener('controllerchange',warm);
    return ()=>{controller.abort();window.clearTimeout(timer);window.removeEventListener('online',warm);navigator.serviceWorker?.removeEventListener('controllerchange',warm)};
  },[]);
}
