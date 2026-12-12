import type { Entry } from './pack';

export const portugueseCoreKey = 'portuguese-core@1.0.0';

// Original glosses for shared Portuguese senses. IDs and definitions in this release are immutable.
const vocabulary: [id: string, word: string, gloss: string, part: string, forms?: string[]][] = [
  ['abrir', 'abrir', 'to open', 'verb', ['abre', 'abriu']],
  ['agua', 'água', 'water', 'noun'],
  ['alto', 'alto', 'high; tall', 'adjective', ['alta', 'altos', 'altas']],
  ['amor', 'amor', 'love; affection', 'noun', ['amores']],
  ['amanha', 'amanhã', 'tomorrow', 'adverb'],
  ['amigo', 'amigo', 'friend', 'noun', ['amiga', 'amigos', 'amigas']],
  ['antes', 'antes', 'before', 'adverb'],
  ['aprender', 'aprender', 'to learn', 'verb', ['aprende', 'aprendi']],
  ['atras', 'atrás', 'behind', 'adverb'],
  ['bandeira', 'bandeira', 'flag', 'noun', ['bandeiras']],
  ['branco', 'branco', 'white', 'adjective', ['branca', 'brancos', 'brancas', 'branquinho', 'branquinhos', 'branquinha', 'branquinhas']],
  ['caminhar', 'caminhar', 'to walk', 'verb', ['caminha', 'caminhamos']],
  ['cantar', 'cantar', 'to sing', 'verb', ['canta', 'cantamos', 'cantou']],
  ['cidade', 'cidade', 'city', 'noun', ['cidades']],
  ['começar', 'começar', 'to begin', 'verb', ['começa', 'começou']],
  ['cor', 'cor', 'color', 'noun', ['cores']],
  ['dia', 'dia', 'day', 'noun', ['dias']],
  ['dizer', 'dizer', 'to say; to tell', 'verb', ['digo', 'diz', 'disse', 'dizem']],
  ['emblema', 'emblema', 'emblem; badge', 'noun', ['emblemas']],
  ['encontrar', 'encontrar', 'to find; to meet', 'verb', ['encontra', 'encontrei']],
  ['escrever', 'escrever', 'to write', 'verb', ['escreve', 'escrevi', 'escreveu']],
  ['espada', 'espada', 'sword', 'noun', ['espadas']],
  ['forca', 'força', 'strength; force', 'noun', ['forças']],
  ['frente', 'frente', 'front', 'noun'],
  ['gloria', 'glória', 'glory', 'noun', ['glórias']],
  ['gritar', 'gritar', 'to shout', 'verb', ['grita', 'gritam', 'gritou']],
  ['hoje', 'hoje', 'today', 'adverb'],
  ['inconfundivel', 'inconfundível', 'unmistakable', 'adjective', ['inconfundíveis']],
  ['juntos', 'junto', 'together', 'adverb', ['juntos', 'juntas']],
  ['ler', 'ler', 'to read', 'verb', ['lê', 'leio', 'li']],
  ['levar', 'levar', 'to take; to carry', 'verb', ['leva', 'levei', 'levou']],
  ['livro', 'livro', 'book', 'noun', ['livros']],
  ['mar', 'mar', 'sea', 'noun', ['mares']],
  ['meu', 'meu', 'my', 'possessive', ['minha', 'meus', 'minhas']],
  ['musica', 'música', 'music; song', 'noun', ['músicas']],
  ['preto', 'preto', 'black', 'adjective', ['preta', 'pretos', 'pretas']],
  ['pergunta', 'pergunta', 'question', 'noun', ['perguntas']],
  ['resposta', 'resposta', 'answer', 'noun', ['respostas']],
  ['rua', 'rua', 'street', 'noun', ['ruas']],
  ['sempre', 'sempre', 'always', 'adverb'],
  ['tempo', 'tempo', 'time', 'noun', ['tempos']],
  ['teu', 'teu', 'your', 'possessive', ['tua', 'teus', 'tuas']],
  ['unidade', 'unidade', 'unity; unit', 'noun', ['unidades']],
  ['verdade', 'verdade', 'truth', 'noun', ['verdades']],
  ['viagem', 'viagem', 'trip; journey', 'noun', ['viagens']],
  ['vida', 'vida', 'life', 'noun', ['vidas']],
];

const establishedIds: Record<string, string> = {
  agua: 'cdd-br-agua-water', amor: 'cdd-br-amor-feeling', atras: 'cdd-br-atras-position',
  cidade: 'cdd-br-cidade-city', frente: 'cdd-br-frente-front', meu: 'cdd-br-meu',
  rua: 'cdd-br-rua-street', sempre: 'cdd-br-sempre', teu: 'cdd-br-teu',
};

export const portugueseCore = vocabulary.map(([id, lemma, meanings, pos, forms = []]): Entry => {
  const [gloss, ...gloss_variants] = meanings.split('; ');
  return {
    id: establishedIds[id] ?? 'pt-core-' + id.normalize('NFD').replace(/\p{M}/gu, ''),
    lemma, gloss, gloss_variants, pos, forms, locale: 'pt-BR', register: 'Neutral',
    accepted: [lemma], media: {},
  };
});
