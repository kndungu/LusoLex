import type { Entry, Pack } from './pack';

const entry = (data: Omit<Entry, 'locale' | 'media' | 'accepted' | 'forms' | 'register'>): Entry => ({
  ...data,
  locale: 'pt-BR',
  register: 'Neutral',
  forms: [data.lemma],
  accepted: [data.lemma],
  media: {},
  distractors: data.pos === 'Noun' ? ['demo-janela', 'demo-chuva', 'demo-mercado'].filter((id) => id !== data.id) : undefined,
});

export const practice: Pack = {
  key: 'practice@1.0.0',
  id: 'practice',
  title: 'Everyday Portuguese',
  version: '1.0.0',
  kind: 'practice',
  locale: 'pt-BR',
  edition: 'Original practice examples',
  coverage: [],
  entries: [
    entry({ id: 'demo-janela', lemma: 'janela', gloss: 'window', pos: 'Noun',
      example: { sentence: 'A janela está aberta.', translation: 'The window is open.', answer: 'janela' } }),
    entry({ id: 'demo-chuva', lemma: 'chuva', gloss: 'rain', pos: 'Noun',
      example: { sentence: 'A chuva parou de repente.', translation: 'The rain stopped suddenly.', answer: 'chuva' } }),
    entry({ id: 'demo-cedo', lemma: 'cedo', gloss: 'early', pos: 'Adverb',
      example: { sentence: 'O mercado abre cedo.', translation: 'The market opens early.', answer: 'cedo' } }),
    entry({ id: 'demo-xicara', lemma: 'xícara', gloss: 'cup', pos: 'Noun',
      example: { sentence: 'Lavei a xícara depois do café.', translation: 'I washed the cup after coffee.', answer: 'xícara' },
      comparison: { lemma: 'chávena', accepted: ['chávena'], production: true,
        example: { sentence: 'A chávena está na mesa.', translation: 'The cup is on the table.', answer: 'chávena' } } }),
    entry({ id: 'demo-onibus', lemma: 'ônibus', gloss: 'bus', pos: 'Noun',
      example: { sentence: 'O ônibus chega às oito.', translation: 'The bus arrives at eight.', answer: 'ônibus' },
      comparison: { lemma: 'autocarro', accepted: ['autocarro'], production: true,
        example: { sentence: 'O autocarro passa pela praça.', translation: 'The bus goes through the square.', answer: 'autocarro' } } }),
    entry({ id: 'demo-devagar', lemma: 'devagar', gloss: 'slowly', pos: 'Adverb',
      example: { sentence: 'Falamos devagar durante a aula.', translation: 'We speak slowly during class.', answer: 'devagar' } }),
    entry({ id: 'demo-caminhar', lemma: 'caminhar', gloss: 'to walk', pos: 'Verb',
      example: { sentence: 'Gosto de caminhar de manhã.', translation: 'I like walking in the morning.', answer: 'caminhar' } }),
    entry({ id: 'demo-mercado', lemma: 'mercado', gloss: 'market', pos: 'Noun',
      example: { sentence: 'Vamos ao mercado comprar frutas.', translation: 'We are going to the market to buy fruit.', answer: 'mercado' } }),
  ],
};
