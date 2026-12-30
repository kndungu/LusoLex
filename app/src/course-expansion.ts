import additions from './course-additions.json' with {type:'json'};
import { entrySchema, type Entry, type Pack } from './pack.ts';
import { pronunciationFor } from './pronunciations.ts';
import { missingCardRequirements } from './card-readiness.ts';
import { publicCourses, resolveCourse } from './public-courses.ts';

// Keep the bundled 1.0.0 releases addressable for historical sessions.
// Only the content publisher assigns a version to an expanded selection.
export const selections = [...publicCourses, {
  id:'public-vitoria', title:'Vitória Anthem', cover:'vitoria-sc' as const, ids:[] as string[],
}];

export async function expandSelection(id:string) {
  const item=selections.find(c=>c.id===id);
  if(!item) throw new Error('Unknown public selection');
  const locale=item.cover?'pt-PT':'pt-BR';
  const base=id==='public-vitoria' ? [] : (await resolveCourse(id)).entries;
  const entries:Entry[]=[...base];
  const pending:{sense:string;missing:string[]}[]=[];
  const ids=additions[id as keyof typeof additions] ?? [];
  if(ids.length) {
    const dictionary:Record<string,object> = locale==='pt-PT'
      ? (await import('./public-pt.json',{with:{type:'json'}})).default
      : (await import('./public-br.json',{with:{type:'json'}})).default;
    const seen=new Set(entries.map(e=>e.id));
    for(const sense of ids) {
      const entry=entrySchema.parse({...dictionary[sense],media:{no_image_reason:'The sentence illustrates this use.'}});
      if(entry.id!==sense || seen.has(sense)) throw new Error('Invalid public sense '+sense);
      seen.add(sense);
      const word=pronunciationFor({sense,locale,text:entry.lemma,kind:'word'});
      const example=entry.example && pronunciationFor({sense,locale,text:entry.example.sentence,kind:'example'});
      if(word) entry.media.word_audio='shared-audio:'+word.sha256;
      if(example) entry.media.example_audio='shared-audio:'+example.sha256;
      const missing=missingCardRequirements(entry,{kind:'course'});
      if(missing.length) pending.push({sense,missing});
      else entries.push(entry);
    }
  }
  return {id,title:item.title,cover:item.cover,locale,entries,pending} satisfies
    Pick<Pack,'id'|'title'|'cover'|'locale'|'entries'> & {pending:typeof pending};
}
