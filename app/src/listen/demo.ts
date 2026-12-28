import type { Track } from './model';
import type { Player } from './youtube';

// Original LusoLex examples, pt-BR Charon, joined with silence at 2.5 and 5.5 seconds.
export const sample: Track = {
  videoId: 'local-demo',
  offsetMs: 0,
  lines: [
    'Pode chover no fim da tarde.',
    'Se chover, eu levo o guarda-chuva azul.',
    'A rua ficou tranquila depois da chuva.',
  ],
  english: [
    'It might rain late this afternoon.',
    'If it rains, I’ll take the blue umbrella.',
    'The street grew quiet after the rain.',
  ],
  cues: [
    { line: 0, startMs: 0 },
    { line: 1, startMs: 2500 },
    { line: 2, startMs: 5500 },
  ],
};
export const vocabulary = [
  ['pode', 'it may'],
  ['chover', 'to rain'],
  ['no fim da tarde', 'in the late afternoon'],
  ['se', 'if'],
  ['eu levo', 'I’ll take'],
  ['guarda-chuva', 'umbrella'],
  ['azul', 'blue'],
  ['rua', 'street'],
  ['ficou', 'became'],
  ['tranquila', 'quiet'],
  ['depois da', 'after the'],
  ['chuva', 'rain'],
].map(([lemma, gloss]) => ({ id: 'demo-' + lemma, lemma, gloss, forms: [] as string[] }));

export function audioPlayer(audio: HTMLAudioElement, failed: () => void): Player {
  return {
    playVideo: () => {
      void audio.play().catch(failed);
    },
    pauseVideo: () => audio.pause(),
    seekTo: (time) => {
      audio.currentTime = time;
    },
    getCurrentTime: () => audio.currentTime,
    getDuration: () => audio.duration || 0,
    getAvailablePlaybackRates: () => [0.75, 1, 1.25],
    getPlaybackRate: () => audio.playbackRate,
    setPlaybackRate: (rate) => {
      audio.playbackRate = rate;
    },
    destroy: () => audio.pause(),
  };
}

// Relative starts from the original pronunciation records, grouped by glossary phrase.
export const sampleStarts = [
  [0, 300, 680, 800, 940, 1040],
  [0, 260, 660, 820, 1080, 1180, 1780],
  [0, 180, 400, 680, 1340, 1580, 1840],
];
