import type { Pack } from './pack';

export const vitoriaCrest = 'https://vitoriasc.pt/wp-content/uploads/2021/07/Logo-512x512-1.png';

export function PackCrest({ pack, size }: { pack: Pick<Pack, 'cover'>; size: number }) {
  if (pack.cover !== 'vitoria-sc') return null;
  return <img className="pack-crest" src={vitoriaCrest} alt="" width={size} height={size} referrerPolicy="no-referrer" />;
}
