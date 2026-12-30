import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
function sharedVisualFiles() {
  const catalog = JSON.parse(readFileSync(new URL('../media/shared-visuals.json', import.meta.url), 'utf8')) as {
    entries: Record<string, { sha256: string; path: string }>;
  };
  const assets = new Map<string, Buffer>();
  for (const { sha256, path } of Object.values(catalog.entries)) {
    if (!/^[a-f0-9]{64}$/.test(sha256) || !/^media\/daily\/\d{4}-\d{2}-\d{2}\/[a-z0-9-]+\/runtime\.webp$/.test(path)) {
      throw new Error('Invalid shared vocabulary illustration path');
    }
    const bytes = readFileSync(new URL('../' + path, import.meta.url));
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('Shared visual digest mismatch');
    assets.set('shared-media/' + sha256 + '.webp', bytes);
  }
  const complete = JSON.parse(readFileSync(new URL('../media/shared-complete-cards.json', import.meta.url), 'utf8')) as {
    entries: Record<string, { word: { sha256: string; path: string }; example: { sha256: string; path: string }; image?: { sha256: string; path: string } }>;
  };
  const audioBatches = new Map<string, Record<string, string>>();
  const { recordings } = JSON.parse(readFileSync(new URL('../media/pronunciations.json', import.meta.url), 'utf8')) as {
    recordings: { sha256: string; path: string }[];
  };
  const resources = Object.values(complete.entries).flatMap(card => [card.word, card.example, card.image]);
  for (const group of [resources, recordings]) {
    for (const resource of group) {
      if (!resource) continue;
      if (!/^[a-f0-9]{64}$/.test(resource.sha256) || !/^media\/daily\/\d{4}-\d{2}-\d{2}\/[a-z0-9-]+\/(audio\.mp3|runtime\.webp)$/.test(resource.path)) throw new Error('Invalid shared card asset');
      const bytes = readFileSync(new URL('../' + resource.path, import.meta.url));
      if (createHash('sha256').update(bytes).digest('hex') !== resource.sha256) throw new Error('Shared card asset digest mismatch');
      const isAudio = resource.path.endsWith('.mp3');
      assets.set(`shared-media/${resource.sha256}.${isAudio ? 'mp3' : 'webp'}`, bytes);
      if (isAudio) {
        const date = resource.path.split('/')[2];
        const day = resource.path.split('/')[3].startsWith('google-') ? 'google-'+date+'-'+resource.sha256[0] : date;
        const batch = audioBatches.get(day) ?? {};
        batch[resource.sha256] = bytes.toString('base64');
        audioBatches.set(day, batch);
      }
    }
  }
  for (const [day, batch] of audioBatches) {
    assets.set(`shared-media/audio-${day}.json`, Buffer.from(JSON.stringify(batch)));
  }
  const offline = [...assets.keys()].filter(name => name.endsWith('.webp') || name.endsWith('.json'));
  assets.set('shared-media/offline-index.json', Buffer.from(JSON.stringify({version:createHash('sha256').update(JSON.stringify(offline.map(name => [name,createHash('sha256').update(assets.get(name)!).digest('hex')]))).digest('hex'), files:offline})));
  return assets;
}

import { selections,expandSelection } from './src/course-expansion.ts';
import { pronunciationFor } from './src/pronunciations.ts';
import { imageForEntry,sharedVisualDigest } from './src/study.ts';
import { curatedTeachingProfile } from './src/teaching.ts';
import { decodeCourse,feedSchema,type CourseRelease } from './src/course-feed.ts';
import { writeFileSync } from 'node:fs';

const lock=new URL('./course-versions.json',import.meta.url);
export async function contentFiles(advance=false){
  const files=sharedVisualFiles();
  const previous:Record<string,{revision:number;signature:string}>=JSON.parse(readFileSync(lock,'utf8'));
  const courses:CourseRelease[]=[];
  for(const item of selections){
    const pack=await expandSelection(item.id);
    const media=new Set<string>();
    const rows=pack.entries.map(entry=>{
      const {media:refs,...facts}=entry;
      const audio=(kind:'word'|'example',text:string)=>{
        const recording=pronunciationFor({sense:entry.id,locale:pack.locale,kind,text});
        if(!recording) throw new Error('Missing recording for '+entry.id);
        media.add('shared-media/'+recording.sha256+'.mp3');
        return recording.sha256;
      };
      const image=sharedVisualDigest(imageForEntry(entry)??'');
      if(image) media.add('shared-media/'+image+'.webp');
      return {...facts,teaching:curatedTeachingProfile(entry),word:audio('word',entry.lemma),
        recording:audio('example',entry.example!.sentence),image,context:refs.no_image_reason};
    });
    const data=Buffer.from(JSON.stringify(rows));
    const sha256=createHash('sha256').update(data).digest('hex');
    const {id,title,cover,locale}=pack;
    const signature=createHash('sha256').update(JSON.stringify([id,title,cover,locale,sha256])).digest('hex');
    if(previous[id]?.signature!==signature){
      if(!advance) throw new Error('Review public changes and run pnpm content:prepare for '+id);
      previous[id]={signature,revision:(previous[id]?.revision??0)+1};
    }
    const mediaBytes=[...media].reduce((n,path)=>{
      const file=files.get(path);
      if(!file) throw new Error('Missing media '+path);
      return n+file.length;
    },0);
    const release={id,title,cover,locale,count:rows.length,bytes:data.length,mediaBytes,sha256,version:'1.0.'+previous[id].revision};
    await decodeCourse(release,Uint8Array.from(data).buffer);
    courses.push(release);
    files.set('courses/'+sha256+'.json',data);
  }
  // Only serve validated historical public editions, never source bundles.
  const archive=new URL('./course-archive/',import.meta.url);
  if(existsSync(archive)) for(const name of readdirSync(archive).filter(n=>n.endsWith('.json'))){
    const {release,rows}=JSON.parse(readFileSync(new URL(name,archive),'utf8'));
    const [item]=feedSchema.parse({schema:1,courses:[release]}).courses;
    if(name!==item.id+'@'+item.version+'.json')throw new Error('Invalid archived release name');
    const data=Buffer.from(JSON.stringify(rows));
    await decodeCourse(item,Uint8Array.from(data).buffer);
    files.set('courses/'+item.sha256+'.json',data);
    files.set('courses/'+name,Buffer.from(JSON.stringify(item)));
  }
  for(const item of courses) files.set('courses/'+item.id+'@'+item.version+'.json',Buffer.from(JSON.stringify(item)));
  files.set('courses/catalog.json',Buffer.from(JSON.stringify(feedSchema.parse({schema:1,courses}))));
  if(advance) writeFileSync(lock,JSON.stringify(previous,null,2)+'\n');
  return files;
}
