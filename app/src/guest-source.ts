import { installPack,type StudyDatabase } from './db';
import { selections,expandSelection } from './course-expansion';
import { hashSource,materializeSourcePack,type SourceDocument,type SourceCard,type LexiconSense } from './source-pack';
import type { Locale,Pack } from './pack';

// Lexicon keys are stable across content-only course editions. They resolve
// original guest backups even when the learner has no installed collections.
async function localDictionaries(){
  return Promise.all(selections.map(async ({id})=>({
    ...await expandSelection(id), key:id+'@1.0.0',
  })));
}

export async function guestLexicon(locale:Locale) {
  const courses=await localDictionaries();
  const senses=new Map<string,LexiconSense>();
  for (const pack of courses.sort((a,b)=>Number(a.locale===locale)-Number(b.locale===locale))) {
    for(const entry of pack.entries) senses.set(entry.id,{entry,packKey:pack.key});
  }
  return [...senses.values()];
}

export async function publicSourceEntries(){
  const courses=await localDictionaries();
  return new Map(courses.flatMap(pack=>pack.entries.map(entry=>[pack.key+'|'+entry.id,{entry,locale:pack.locale}] as const)));
}

export async function buildGuestSource(title:string,locale:Locale,document:SourceDocument,cards:SourceCard[],id:string){
  const entries=await publicSourceEntries();
  const release={collection_id:id,pack_key:id+'@1.0.0',source_id:await hashSource(document),title,locale,entry_count:cards.length,current_release:true};
  const pack=await materializeSourcePack(release,document,cards,(key,sense)=>entries.get(key+'|'+sense)?.entry);
  applyPublicAudio(pack,cards,entries);
  return pack;
}

export function applyPublicAudio(pack:Pack,cards:SourceCard[],entries:Awaited<ReturnType<typeof publicSourceEntries>>){
  // A shared sense keeps its canonical identity and the dialect of its actual recording.
  for(const [index,{sense}] of cards.entries()){
    if(sense.kind!=='canonical') continue;
    const match=entries.get(sense.packKey+'|'+sense.id);
    if(!match)continue;
    pack.entries[index]={...match.entry,frequency:pack.entries[index].frequency};
    pack.sourceAudioLocales![sense.id]=match.locale;
  }
}

export async function saveGuestSource(database:StudyDatabase,title:string,locale:Locale,document:SourceDocument,cards:SourceCard[],id:string){
  if(database.account) throw new Error('Choose a local profile first.');
  const pack=await buildGuestSource(title,locale,document,cards,id);
  await database.transaction('rw',[database.packs,database.collections,database.sourceMaps,database.assets,database.settings,database.outbox,database.cloudState],async()=>{
    await installPack(pack,[],database);
    await database.sourceMaps.put({document,cards,packKey:pack.key});
  });
  return pack;
}
