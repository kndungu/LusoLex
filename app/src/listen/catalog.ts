import type { Pack } from '../pack';

// Editorially identified recording references, checked against publisher/club metadata.
// Availability must still be validated on the viewer's market before attachment.
const recordings = {
  'sporting-march': { videoId:'XtSDUFLEjiM', title:'A Marcha do Sporting', artist:'Maria José Valério', evidence:'https://www.sporting.pt/pt/noticias/clube/noticias/2021-03-06/adeus-a-maria-jose-valerio-em-alvalade', verifiedOn:'2026-12-28' },
  'sporting-chant': { videoId:'CKThDImMq3o', title:'O Mundo Sabe Que', artist:'Sporting Clube de Portugal', evidence:'https://www.youtube.com/watch?v=CKThDImMq3o', verifiedOn:'2026-12-28' },
} as const;

export function recommendedRecording(pack: Pick<Pack,'cover'|'title'>) {
  if(pack.cover==='sporting-march' && pack.title.toLocaleLowerCase().includes('marcha do sporting')) return recordings['sporting-march'];
  if(pack.cover==='sporting-chant' && pack.title.toLocaleLowerCase().includes('mundo sabe que')) return recordings['sporting-chant'];
}
export function recordingQuery(pack:Pick<Pack,'cover'|'title'>) {
  if(pack.cover==='vitoria-sc') return 'Hino Vitória Sport Clube Guimarães';
  const known=recommendedRecording(pack);
  return known ? known.title+' '+known.artist : pack.title;
}
