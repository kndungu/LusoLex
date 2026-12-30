import {contentFiles} from '../content.ts';
import {mkdirSync,writeFileSync,renameSync} from 'node:fs';
const files=await contentFiles(process.argv.includes('--advance'));
const root=new URL('../dist/',import.meta.url);
for(const [path,data] of files){
  const target=new URL(path,root);
  mkdirSync(new URL('.',target),{recursive:true});
  writeFileSync(new URL(path+'.tmp',root),data);
  renameSync(new URL(path+'.tmp',root),target);
}
console.log('Verified public courses',JSON.parse(files.get('courses/catalog.json')).courses.map(c=>[c.id,c.version,c.count]));
