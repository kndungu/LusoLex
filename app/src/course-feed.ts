import { z } from 'zod';
import { digest,entrySchema,localeSchema,packCoverSchema,type Pack } from './pack.ts';
import { isStudyReady } from './study.ts';

const hash=z.string().regex(/^[a-f0-9]{64}$/);
const release=z.strictObject({
  id:z.string().regex(/^public-[a-z0-9-]{1,72}$/),
  version:z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),
  title:z.string().trim().min(1).max(150), locale:localeSchema, cover:packCoverSchema.optional(),
  count:z.int().min(1).max(5000), bytes:z.int().positive().max(16000000),
  mediaBytes:z.int().positive(), sha256:hash,
});
export const feedSchema=z.strictObject({schema:z.literal(1),courses:z.array(release).min(1).max(250)})
  .refine(f=>new Set(f.courses.map(c=>c.id)).size===f.courses.length);
export type CourseRelease=z.infer<typeof release>;
const row=entrySchema.omit({media:true,frequency:true,first_ms:true,token_frequency:true,comparison:true}).extend({
  word:hash,recording:hash,image:hash.optional(),context:z.string().min(1).max(500).optional(),
}).strict();
export async function decodeCourse(item:CourseRelease,bytes:ArrayBuffer):Promise<Pack>{
  if(bytes.byteLength!==item.bytes || await digest(bytes)!==item.sha256) throw new Error('Course verification failed. Please retry.');
  const rows=z.array(row).length(item.count).parse(JSON.parse(new TextDecoder().decode(bytes)));
  const entries=rows.map(({word,recording,image,context,...entry})=>({...entry,media:{
    word_audio:'published-audio:'+word,example_audio:'published-audio:'+recording,
    image:image && 'shared-visual:'+image,no_image_reason:context,
  }}));
  if(new Set(entries.map(e=>e.id)).size!==entries.length || entries.some(e=>!isStudyReady(e,{kind:'course'})))
    throw new Error('This edition has duplicate or incomplete cards.');
  const {id,version,locale,title,cover}=item;
  return {id,version,key:id+'@'+version,title,cover,locale,kind:'course',coverage:[],entries,
    manifestHash:item.sha256,edition:'Public vocabulary selection',
    sourceAudioLocales:Object.fromEntries(entries.map(e=>[e.id,locale]))};
}
