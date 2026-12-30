import {contentFiles} from '../content.ts';
import {mkdirSync,writeFileSync,renameSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {feedSchema,decodeCourse} from '../src/course-feed.ts';
const advance=process.argv.includes('--advance');
let files=await contentFiles(advance);
if(advance){
  // Capture the last published bytes when an edition changes. Never archive a
  // draft from dist, which may have been rebuilt repeatedly before publication.
  const readPublished=name=>execFileSync('git',['show','origin/gh-pages:courses/'+name],{maxBuffer:16000000});
  const previous=feedSchema.parse(JSON.parse(readPublished('catalog.json')));
  const current=JSON.parse(files.get('courses/catalog.json'));
  for(const release of previous.courses){
    if(current.courses.some(c=>c.id===release.id && c.version===release.version))continue;
    const bytes=readPublished(release.sha256+'.json');
    await decodeCourse(release,Uint8Array.from(bytes).buffer);
    const archive=new URL('../course-archive/',import.meta.url);
    mkdirSync(archive,{recursive:true});
    writeFileSync(new URL(release.id+'@'+release.version+'.json',archive),
      JSON.stringify({release,rows:JSON.parse(bytes)},null,2)+'\n');
  }
  files=await contentFiles();
}
const root=new URL('../dist/',import.meta.url);
for(const [path,data] of files){
  const target=new URL(path,root);
  mkdirSync(new URL('.',target),{recursive:true});
  writeFileSync(new URL(path+'.tmp',root),data);
  renameSync(new URL(path+'.tmp',root),target);
}
console.log('Verified public courses',JSON.parse(files.get('courses/catalog.json')).courses.map(c=>[c.id,c.version,c.count]));
