import br from './br-course-ids.json' with { type:'json' };
import { entrySchema, type Pack, type Entry } from './pack.ts';
import { sharedBrazilianEntries } from './shared-cards.ts';
import { pronunciationFor } from './pronunciations.ts';
import { isStudyReady } from './study.ts';
import mundo from './mundo-ids.json' with { type:'json' };
import marcha from './marcha-ids.json' with { type:'json' };

export const starterId = 'public-foundations';
const brazil = new Map(sharedBrazilianEntries().map(entry=>[entry.id,entry]));
function brazilian(ids:string[]) {
  return ids.flatMap(id=>brazil.get(id) ?? []);
}
function course(id:string, title:string, entries:Entry[], cover?:Pack['cover']):Pack {
  const locale = cover ? 'pt-PT' : 'pt-BR';
  return {id, title, version:'1.0.0', key:id+'@1.0.0', kind:'course', locale, entries,
    edition:'Public vocabulary selection', coverage:[], cover,
    sourceAudioLocales:Object.fromEntries(entries.map(e=>[e.id,locale]))};
}
export const starter = course(starterId,'Portuguese Foundations',brazilian(br.starter));
const cidade = course('public-cidade','Cidade de Deus · Essentials',brazilian(br.cidade));
export const publicCourses = [
  {id:starter.id,title:starter.title,ids:starter.entries.map(e=>e.id),cover:undefined},
  {id:'public-mundo',title:'Sporting CP · O Mundo Sabe Que',ids:mundo,cover:'sporting-chant' as const},
  {id:'public-marcha',title:'Sporting CP · A Marcha do Sporting',ids:marcha,cover:'sporting-march' as const},
  {id:cidade.id,title:cidade.title,ids:cidade.entries.map(e=>e.id),cover:undefined},
];

export async function resolveCourse(id:string) {
  const item=publicCourses.find(c=>c.id===id);
  if (!item) throw new Error('Unknown course');
  if (id===starter.id) return starter;
  if (id===cidade.id) return cidade;
  const {default:dictionary}=await import('./public-pt.json',{with:{type:'json'}});
  const entries=item.ids.map(sense=>{
    const entry=entrySchema.parse({...dictionary[sense as keyof typeof dictionary],media:{no_image_reason:'The sentence illustrates this use.'}});
    const word=pronunciationFor({sense,locale:'pt-PT',text:entry.lemma,kind:'word'});
    const example=pronunciationFor({sense,locale:'pt-PT',text:entry.example!.sentence,kind:'example'});
    if (!word || !example) throw new Error('Missing course recordings for '+entry.lemma);
    entry.media.word_audio='shared-audio:'+word.sha256;
    entry.media.example_audio='shared-audio:'+example.sha256;
    return entry;
  });
  const pack=course(item.id,item.title,entries,item.cover);
  if(entries.some(entry=>!isStudyReady(entry,pack))) throw new Error('This edition is missing required learning material.');
  return pack;
}
