import type { Pack, PackCover } from './pack';
import sportingChant from '../../media/collection-covers/sporting-chant.webp';
import sportingMarch from '../../media/collection-covers/sporting-march.webp';

export const vitoriaCrest = 'https://vitoriasc.pt/wp-content/uploads/2021/07/Logo-512x512-1.png';

const covers: Record<PackCover, string> = {
  'vitoria-sc': vitoriaCrest,
  'sporting-chant': sportingChant,
  'sporting-march': sportingMarch,
};

export function PackCrest({ pack, size }: { pack: Pick<Pack, 'cover'>; size: number }) {
  if (!pack.cover) return null;
  const illustration = pack.cover !== 'vitoria-sc';
  return <img className={illustration ? 'pack-crest pack-cover-art' : 'pack-crest'} src={covers[pack.cover]}
    alt="" width={size} height={size} referrerPolicy="no-referrer" />;
}
