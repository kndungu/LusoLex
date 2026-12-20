import { createEmptyCard, fsrs, Rating, State } from 'ts-fsrs';
import type { Card, Grade } from 'ts-fsrs';
import type { Entry, Locale, Pack } from './pack';

export const skills = ['meaning', 'listening', 'listening-pt-PT', 'context', 'production', 'listening-meaning', 'listening-meaning-pt-PT', 'production-native'] as const;
export type Skill = typeof skills[number];
export function isListeningSkill(skill: Prompt['skill']): skill is 'listening' | 'listening-pt-PT' | 'listening-meaning' | 'listening-meaning-pt-PT' {
  return skill === 'listening' || skill === 'listening-pt-PT' || isListeningMeaning(skill);
}
export function isListeningMeaning(skill: Prompt['skill']) {
  return skill === 'listening-meaning' || skill === 'listening-meaning-pt-PT';
}
export const isEnglishAnswer = (skill: Prompt['skill']) => skill === 'meaning' || isListeningMeaning(skill);
export const isProduction = (skill: Prompt['skill']) => skill === 'production' || skill === 'production-native';
export type Result = 'correct' | 'near_miss' | 'incorrect';
export type Settings = { dailyNew: number; retention: number; timezone: string; spoilers: boolean };
export type Progress = {
  id: string; entryId: string; skill: Skill; algorithm: 'ts-fsrs/5.4.2'; card: Card;
  delayedRecall: boolean;
  firstReviewAt?: string;
};
export type Introduction = { entryId: string; introducedAt: string };
export type Review = {
  id: string; entryId: string; skill: Skill; at: string; sessionId: string;
  answer: string; result: Result; rating: Grade; retention: number; assisted?: boolean;
};
export type Prompt = {
  entryId: string; skill: Skill | 'introduce'; locale: Locale;
  cue: string; supporting?: string; answers: string[]; choices?: string[]; audio?: string; packKey?: string;
};
export type Session = {
  id: string; sessionId: string; packKey: string; type: 'learn' | 'review'; prompts: Prompt[]; cursor: number;
  draft: string; feedback?: Review; createdAt: string;
};

const DAY = 24 * 60 * 60 * 1000;
export const mixedReviewId = 'lusolex-daily-review';
export const mixedReviewKey = `${mixedReviewId}@1.0.0`;
const fallbackZone = new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export const defaultSettings: Settings = { dailyNew: 10, retention: 0.9, timezone: fallbackZone, spoilers: false };
export const cardId = (entryId: string, skill: Skill) => `${entryId}:${skill}`;

export const skillLabels: Record<Skill | 'introduce', string> = {
  meaning: 'Reading recall', listening: 'Dictation', 'listening-pt-PT': 'PT-PT dictation',
  context: 'Context', production: 'PT-PT production', introduce: 'New word',
  'listening-meaning': 'Listening comprehension', 'listening-meaning-pt-PT': 'PT-PT listening comprehension',
  'production-native': 'Active vocabulary',
};

const dayFormats = new Map<string, Intl.DateTimeFormat>();
export function dayKey(date: Date, zone: string): string {
  let format = dayFormats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dayFormats.set(zone, format);
  }
  return format.format(date);
}

function normalize(answer: string) {
  return answer.normalize('NFC').trim().toLocaleLowerCase('pt')
    .replace(/[‘’ʼ＇]/gu, "'").replace(/[.!?…]+$/u, '').trimEnd().replace(/\s+/gu, ' ');
}
const withoutMarks = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '');

function annotationParts(answer: string) {
  const annotations: string[] = [];
  const closing: string[] = [];
  let start = 0;
  let cursor = 0;
  let bare = '';
  for (let index = 0; index < answer.length; index++) {
    const character = answer[index];
    if (character === '(' || character === '[') {
      if (!closing.length) start = index;
      closing.push(character === '(' ? ')' : ']');
    } else if (character === closing.at(-1)) {
      closing.pop();
      if (!closing.length) {
        bare += answer.slice(cursor, start) + ' ';
        annotations.push(answer.slice(start, index + 1));
        cursor = index + 1;
      }
    }
  }
  return { bare: normalize(bare + answer.slice(cursor)), annotations };
}

function matchesAnswer(input: string, expected: string) {
  if (input === expected) return true;
  if (!expected.includes('(') && !expected.includes('[')) return false;
  const actual = annotationParts(input);
  const target = annotationParts(expected);
  if (!target.bare || actual.bare !== target.bare || !target.annotations.length) return false;
  let position = 0;
  // A learner may omit notes, but any notes they include must agree with the accepted answer.
  return actual.annotations.every((annotation) => {
    const match = target.annotations.indexOf(annotation, position);
    if (match < 0) return false;
    position = match + 1;
    return true;
  });
}

export function gradeAnswer(input: string, accepted: string[]): Result {
  const normalized = normalize(input);
  const variants = accepted.map(normalize);
  if (variants.some((variant) => matchesAnswer(normalized, variant))) return 'correct';
  const contrastiveAccents = [['avó', 'avô'], ['pode', 'pôde'], ['por', 'pôr'], ['tem', 'têm'], ['vem', 'vêm'], ['e', 'é']];
  if (contrastiveAccents.some((group) => group.includes(normalized) && variants.some((variant) => group.includes(variant)))) return 'incorrect';
  if (variants.some((variant) => matchesAnswer(withoutMarks(normalized), withoutMarks(variant)))) return 'near_miss';
  return 'incorrect';
}

export function previewRating(result: Result): Grade {
  if (result === 'correct') return Rating.Good;
  if (result === 'near_miss') return Rating.Hard;
  return Rating.Again;
}

function scheduler(retention: number) {
  return fsrs({ request_retention: retention, enable_fuzz: false });
}

export function schedule(entryId: string, skill: Skill, old: Progress | undefined, result: Result, rating: Grade, now: Date, retention: number, assisted = false): Progress {
  const card = old?.card ?? createEmptyCard<Card>(now);
  if (card.last_review && now < card.last_review) throw new Error('Review time predates the last review');
  const delayed = card.last_review !== undefined && now.getTime() - card.last_review.getTime() >= DAY;
  return {
    id: cardId(entryId, skill), entryId, skill, algorithm: 'ts-fsrs/5.4.2',
    card: scheduler(retention).next(card, now, rating).card,
    firstReviewAt: old?.firstReviewAt ?? card.last_review?.toISOString() ?? now.toISOString(),
    delayedRecall: result !== 'incorrect' && rating !== Rating.Again
      && (old?.delayedRecall === true || (delayed && !assisted && result === 'correct')),
  };
}

export function recalledMeanings(states: Progress[], now: Date) {
  const retention = scheduler(0.9);
  return new Set(states.filter((state) => state.skill === 'meaning'
    && state.delayedRecall && state.card.state === State.Review
    && retention.get_retrievability(state.card, now, false) >= 0.9).map((state) => state.entryId));
}

export function coverage(pack: Pack, states: Progress[], now: Date, mastered = recalledMeanings(states, now)) {
  const segments = new Map<number, { total: number; mastered: number }>();
  let total = 0;
  let familiar = 0;
  for (const group of pack.coverage) {
    const count = group.entry_ids.length && group.entry_ids.every((id) => mastered.has(id)) ? group.count : 0;
    total += group.count;
    familiar += count;
    const segment = segments.get(group.segment_ms) ?? { total: 0, mastered: 0 };
    segment.total += group.count;
    segment.mastered += count;
    segments.set(group.segment_ms, segment);
  }
  return { total, familiar, mastered, fraction: total ? familiar / total : null, segments };
}

export function dailyPlan(pack: Pack, introductions: Introduction[], progress: Progress[], settings: Settings, now: Date, practiceAudio = false, unrestricted = false) {
  const today = dayKey(now, settings.timezone);
  const introduced = new Map(introductions.map(({ entryId, introducedAt }) => [entryId, new Date(introducedAt)]));
  const learnedToday = introductions.filter(({ introducedAt }) => dayKey(new Date(introducedAt), settings.timezone) === today).length;
  const allowance = Math.max(0, settings.dailyNew - learnedToday);
  const states = new Map(progress.map((state) => [state.id, state]));
  const entries = pack.entries.filter((entry) => isStudyReady(entry, pack));
  if (pack.kind !== 'practice' && pack.kind !== 'course') {
    entries.sort((a, b) => (b.frequency ?? 0) - (a.frequency ?? 0) || a.id.localeCompare(b.id));
  }
  const due = entries.filter((entry) => introduced.has(entry.id)).flatMap((entry) => (
    availableSkills(entry, pack.kind === 'practice' && practiceAudio,
      Boolean(pack.sourceContexts?.[entry.id]), pack.sourceAudioLocales?.[entry.id]).flatMap((skill) => {
      const state = states.get(cardId(entry.id, skill));
      const introducedAt = introduced.get(entry.id)!;
      const delay = skill === 'meaning' ? 0 : isListeningMeaning(skill) ? 1 :
        isProduction(skill) ? 2 : 3;
      const due = state?.card.due ?? new Date(introducedAt.getTime() + delay * DAY);
      return due <= now ? [{ entry, skill, due, newSkill: !state || state.card.reps === 0,
        repetitions: state?.card.reps ?? 0, lapses: state?.card.lapses ?? 0,
        learning: state?.card.state !== State.Review }] : [];
    })
  )).sort((a, b) => a.due.getTime() - b.due.getTime()
    || a.entry.id.localeCompare(b.entry.id) || skills.indexOf(a.skill) - skills.indexOf(b.skill));
  return { allowance, learnedToday, due: unrestricted ? due : limitNewSkills(due, progress, settings, now, introductions), studyReady: entries.length,
    next: entries.filter((entry) => !introduced.has(entry.id)).slice(0, allowance) };
}

export type SkillReview = { entry: Entry; skill: Skill; due: Date; newSkill: boolean; repetitions: number; lapses: number; learning: boolean };
export type DueReview = SkillReview & { pack: Pack };

export function globalDailyPlan(packs: Pack[], focus: Pack | undefined, introductions: Introduction[], progress: Progress[],
  settings: Settings, now: Date, practiceAudio = false) {
  const plans = packs.map((pack) => ({ pack, plan: dailyPlan(pack, introductions, progress, settings, now, practiceAudio, true) }));
  const unique = new Map<string, DueReview>();
  // Prefer the weekly focus for shared cards, then use a stable source order on every device.
  for (const { pack, plan } of [...plans].sort((a, b) => Number(b.pack.id === focus?.id) - Number(a.pack.id === focus?.id)
    || a.pack.id.localeCompare(b.pack.id))) {
    for (const item of plan.due) {
      const id = cardId(item.entry.id, item.skill);
      if (!unique.has(id)) unique.set(id, { ...item, pack });
    }
  }
  const allDue = [...unique.values()].sort((a, b) => a.due.getTime() - b.due.getTime()
    || a.entry.id.localeCompare(b.entry.id) || skills.indexOf(a.skill) - skills.indexOf(b.skill));
  const due = limitNewSkills(allDue, progress, settings, now, introductions);
  const focusPlan = plans.find(({ pack }) => pack.id === focus?.id)?.plan;
  const learnedToday = introductions.filter(({ introducedAt }) => dayKey(new Date(introducedAt), settings.timezone) === dayKey(now, settings.timezone)).length;
  const allowance = Math.max(0, settings.dailyNew - learnedToday);
  // High review workloads slow introductions while still making space for the new song.
  const target = due.length >= 60 ? Math.ceil(settings.dailyNew / 4)
    : due.length >= 30 ? Math.ceil(settings.dailyNew / 2) : settings.dailyNew;
  const next = (focusPlan?.next ?? []).slice(0, Math.min(allowance, Math.max(0, target - learnedToday)));
  return { due, next, allowance, learnedToday, target, studyReady: focusPlan?.studyReady ?? 0 };
}

// Bound additional skill tracks per day, across all collections, and introduce one per word at a time.
export function limitNewSkills<T extends SkillReview>(due: T[], progress: Progress[], settings: Settings, now: Date, introductions: Introduction[]) {
  const today = dayKey(now, settings.timezone);
  const introducedToday = new Set(introductions.filter((intro) =>
    dayKey(new Date(intro.introducedAt), settings.timezone) === today).map((intro) => intro.entryId));
  const started = progress.filter((state) => state.skill !== 'meaning' && state.firstReviewAt &&
    !introducedToday.has(state.entryId) && dayKey(new Date(state.firstReviewAt), settings.timezone) === today).length;
  let remaining = Math.max(0, Math.max(5, settings.dailyNew) - started);
  const selected = new Set<string>();
  return due.filter((item) => {
    if (!item.newSkill || item.skill === 'meaning') return true;
    if (remaining === 0 || selected.has(item.entry.id)) return false;
    selected.add(item.entry.id);
    remaining--;
    return true;
  });
}

export function isStudyReady(entry: Entry, pack: Pick<Pack, 'kind'>): boolean {
  if (pack.kind === 'source') return entry.pos !== 'Unreviewed' && Boolean(entry.gloss.trim());
  if (pack.kind !== 'preview') return true;
  const { comparison, example, pronunciation, media } = entry;
  return Boolean(example && pronunciation && media.word_audio && media.example_audio
    && (media.image || media.no_image_reason)
    && (!comparison?.production || (comparison.pronunciation && comparison.word_audio && comparison.example_audio)));
}

function canProduce(entry: Entry) {
  // Function words require a contextual cue. A bare English translation is often ambiguous.
  return /^(noun|verb|adjective|adverb|expression|interjection|numeral)$/i.test(entry.pos);
}

export function availableSkills(entry: Entry, practiceAudio: boolean, sourceContext = false, audioLocale?: Locale): Skill[] {
  const spokenLocale = audioLocale ?? entry.locale;
  const audio = Boolean(practiceAudio || entry.media.word_audio);
  return skills.filter((skill) => {
    if (skill === 'listening' || skill === 'listening-meaning') return spokenLocale === 'pt-BR' && audio;
    if (skill === 'listening-pt-PT' || skill === 'listening-meaning-pt-PT') return spokenLocale === 'pt-PT' && audio;
    if (skill === 'context') return Boolean(entry.example || sourceContext || additionalExample(entry));
    if (skill === 'production') return entry.comparison?.production === true;
    if (skill === 'production-native') return canProduce(entry);
    return true;
  });
}

// Explicitly contrasting meanings, usable in any collection without generating unverified options.
const contrastGroups = [
  ['black', 'white', 'green', 'red', 'blue', 'yellow'],
  ['always', 'never', 'sometimes', 'rarely'],
  ['front', 'back', 'side', 'middle'],
  ['heart', 'head', 'hand', 'foot'],
  ['love', 'fear', 'hope', 'anger', 'joy'],
  ['flag', 'sword', 'shield', 'crown', 'emblem'],
  ['world', 'day', 'night', 'year'],
  ['lion', 'dog', 'cat', 'horse'],
  ['grandson', 'grandparents', 'brother', 'uncle'],
  ['to sing', 'to shout', 'to whisper', 'to listen', 'to see'],
  ['to bring', 'to take', 'to leave', 'to stay'],
  ['to learn', 'to teach', 'to forget', 'to remember'],
  ['more', 'less', 'enough', 'too much'],
  ['victory', 'defeat', 'draw'],
  ['truth', 'lie', 'question', 'answer'],
  ['ill', 'healthy', 'tired', 'awake'],
  ['window', 'door', 'roof', 'wall'],
  ['beach', 'mountain', 'river', 'forest'],
  ['to be born', 'to grow', 'to sleep', 'to die'],
  ['to do', 'to undo', 'to repair', 'to break'],
  ['to know', 'to guess', 'to doubt', 'to forget'],
  ['to be', 'to become', 'to disappear', 'to remain'],
  ['to go', 'to return', 'to arrive', 'to wait'],
  ['to say', 'to ask', 'to answer', 'to explain'],
  ['glory', 'shame', 'honour', 'disgrace'],
  ['unity', 'division', 'conflict', 'agreement'],
  ['march (music)', 'waltz', 'tango', 'lullaby'],
  ['colour', 'shape', 'size', 'weight'],
  ['unmistakable', 'uncertain', 'invisible', 'unknown'],
  ['loudly', 'quietly', 'slowly', 'carefully'],
  ['behind', 'ahead', 'above', 'below'],
  ['end', 'beginning', 'middle', 'pause'],
];

export function meaningAnswers(entry: Entry) {
  const values = [entry.gloss, ...(entry.gloss_variants ?? [])];
  for (const value of [...values]) {
    if (entry.pos.toLowerCase() === 'verb' && /^to [a-z]+$/i.test(value)) values.push(value.slice(3));
    if (normalize(value) === "let's") values.push('lets');
  }
  return [...new Set(values)];
}

function curatedChoices(entry: Entry) {
  const base = normalize(entry.gloss);
  const group = contrastGroups.find((items) => items.includes(base));
  return (group ?? []).filter((item) => gradeAnswer(item, meaningAnswers(entry)) !== 'correct');
}

function choices(entry: Entry, pack: Pack) {
  const answers = meaningAnswers(entry);
  const variants = (entry.distractors ?? []).flatMap((id) => {
    const other = pack.entries.find((candidate) => candidate.id === id);
    if (!other || other.id === entry.id || other.pos !== entry.pos || other.lemma === entry.lemma) return [];
    return [other.gloss, ...(other.gloss_variants ?? [])].some((gloss) => gradeAnswer(gloss, answers) === 'correct')
      ? [] : [other.gloss];
  });
  const result = Array.from(new Map([entry.gloss, ...variants, ...curatedChoices(entry)].map((gloss) => [normalize(gloss), gloss])).values());
  return result.length > 1 ? [entry.gloss, ...result.filter((value) => value !== entry.gloss).slice(0, 3)].sort((a, b) => a.localeCompare(b, 'en')) : undefined;
}

// Original examples keyed by spelling and meaning so polysemous words do not inherit irrelevant contexts.
const addedExamples: [string, string, string, string, string][] = [
  ['coração', 'heart', 'O coração bate depressa.', 'The heart beats fast.', 'coração'],
  ['amor', 'love', 'Ela fala com amor.', 'She speaks with love.', 'amor'],
  ['bandeira', 'flag', 'A bandeira está no mastro.', 'The flag is on the flagpole.', 'bandeira'],
  ['mundo', 'world', 'Quero conhecer o mundo.', 'I want to see the world.', 'mundo'],
  ['verdade', 'truth', 'Ele disse a verdade.', 'He told the truth.', 'verdade'],
  ['esperança', 'hope', 'Ainda temos esperança.', 'We still have hope.', 'esperança'],
  ['fé', 'faith', 'Ela tem muita fé.', 'She has a lot of faith.', 'fé'],
  ['vitória', 'victory', 'Todos celebraram a vitória.', 'Everyone celebrated the victory.', 'vitória'],
  ['gritar', 'to shout', 'Não é preciso gritar.', 'There is no need to shout.', 'gritar'],
  ['cantar', 'to sing', 'Gostamos de cantar juntos.', 'We like to sing together.', 'cantar'],
  ['aprender', 'to learn', 'Quero aprender mais.', 'I want to learn more.', 'aprender'],
  ['ouvir', 'to hear', 'Consigo ouvir a música.', 'I can hear the music.', 'ouvir'],
  ['ver', 'to see', 'Quero ver o mar.', 'I want to see the sea.', 'ver'],
  ['fazer', 'to do', 'O que vamos fazer hoje?', 'What are we going to do today?', 'fazer'],
  ['dizer', 'to say', 'Preciso de dizer uma coisa.', 'I need to say something.', 'dizer'],
  ['sempre', 'always', 'Chego sempre cedo.', 'I always arrive early.', 'sempre'],
  ['praia', 'beach', 'A praia fica perto daqui.', 'The beach is near here.', 'praia'],
  ['dia', 'day', 'Foi um dia longo.', 'It was a long day.', 'dia'],
  ['leão', 'lion', 'O leão dorme à sombra.', 'The lion sleeps in the shade.', 'leão'],
  ['cor', 'colour', 'Qual é a tua cor preferida?', 'What is your favourite colour?', 'cor'],
  ['saber', 'to know', 'Quero saber a resposta.', 'I want to know the answer.', 'saber'],
  ['levar', 'to take', 'Vou levar um casaco.', 'I will take a jacket.', 'levar'],
  ['trazer', 'to bring', 'Vamos trazer água?', 'Shall we bring water?', 'trazer'],
  ['andar', 'to walk', 'Gostamos de andar a pé.', 'We like to walk.', 'andar'],
  ['a', 'the (feminine singular)', 'A casa fica aqui.', 'The house is here.', 'A'],
  ['a', 'the (feminine)', 'A janela está aberta.', 'The window is open.', 'A'],
  ['o', 'the', 'O livro está fechado.', 'The book is closed.', 'O'],
  ['sem', 'without', 'Saí sem o casaco.', 'I left without the jacket.', 'sem'],
  ['em frente', 'forward', 'Segue em frente.', 'Keep going forward.', 'em frente'],
  ['dar um jeito', 'find a way', 'Vou dar um jeito nisso.', 'I will find a way to sort that out.', 'dar um jeito'],
];

export function additionalExample(entry: Entry): Entry['example'] {
  const match = addedExamples.find(([lemma, gloss]) => lemma === entry.lemma && normalize(gloss) === normalize(entry.gloss));
  if (!match) return undefined;
  const [, , sentence, translation, answer] = match;
  return { sentence, translation, answer };
}

export function makePrompt(entry: Entry, skill: Prompt['skill'], pack: Pack, options: { scaffold?: boolean; contextVariant?: number } = {}): Prompt {
  const { id: entryId, locale, example } = entry;
  const source = pack.sourceContexts?.[entryId];
  const observed = source ? source.text.slice(source.start, source.end) : entry.lemma;
  switch (skill) {
    case 'introduce':
      return { entryId, skill, locale: source ? pack.locale : locale, cue: observed, answers: [entry.gloss] };
    case 'meaning':
      return { entryId, skill, locale: source ? pack.locale : locale, cue: observed, answers: meaningAnswers(entry), choices: options.scaffold ? choices(entry, pack) : undefined };
    case 'listening-meaning':
    case 'listening-meaning-pt-PT':
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale,
        cue: entry.lemma, answers: meaningAnswers(entry), audio: entry.media.word_audio };
    case 'listening':
    case 'listening-pt-PT':
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale,
        cue: entry.lemma, answers: [...new Set([entry.lemma, ...entry.accepted])], audio: entry.media.word_audio };
    case 'production-native': {
      const dialect = pack.sourceAudioLocales?.[entryId] ?? locale;
      const supporting = entry.example?.translation ? entry.pos + ' · ' + entry.example.translation : entry.pos;
      return { entryId, skill, locale: dialect, cue: entry.gloss, supporting,
        answers: [...new Set([entry.lemma, ...entry.accepted])] };
    }
    case 'production':
      return { entryId, skill, locale: 'pt-PT', cue: entry.gloss, answers: [entry.comparison!.lemma, ...entry.comparison!.accepted] };
    case 'context': {
      const extra = additionalExample(entry);
      const contexts = [source ? 'source' : undefined, example, extra].filter(Boolean);
      const selected = contexts[(options.contextVariant ?? 0) % contexts.length];
      if (selected === 'source' && source) {
        return { entryId, skill, locale: pack.locale,
          cue: source.text.slice(0, source.start) + '______' + source.text.slice(source.end),
          supporting: entry.gloss, answers: [observed] };
      }
      const chosen = typeof selected === 'object' ? selected : example;
      if (!chosen) throw new Error(`No study example for ${entryId}`);
      const pattern = chosen.answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const cloze = chosen.sentence.replace(new RegExp(`(?<![\\p{L}\\p{M}])${pattern}(?![\\p{L}\\p{M}])`, 'giu'), '______');
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale, cue: cloze, supporting: chosen.translation, answers: [chosen.answer] };
    }
  }
}

export function makeReviewPrompt(item: SkillReview, pack: Pack) {
  return makePrompt(item.entry, item.skill, pack, {
    // After a lapse, offer vetted recognition support occasionally. Independent recall remains primary.
    scaffold: item.skill === 'meaning' && (item.lapses > 0 || item.learning) && item.repetitions > 1 && item.repetitions % 3 === 0,
    contextVariant: item.repetitions,
  });
}

export function makeLearningPrompts(entries: Entry[], pack: Pack, practiceAudio: boolean) {
  const prompts: Prompt[] = [];
  for (let offset = 0; offset < entries.length; offset += 3) {
    const group = entries.slice(offset, offset + 3);
    prompts.push(...group.map((entry) => makePrompt(entry, 'introduce', pack)));
    prompts.push(...group.map((entry) => makePrompt(entry, 'meaning', pack)));
    for (const entry of group) {
      const audio = availableSkills(entry, practiceAudio, Boolean(pack.sourceContexts?.[entry.id]),
        pack.sourceAudioLocales?.[entry.id]).find(isListeningMeaning);
      if (audio) prompts.push(makePrompt(entry, audio, pack));
      else if (entry.example || pack.sourceContexts?.[entry.id] || additionalExample(entry)) prompts.push(makePrompt(entry, 'context', pack));
    }
  }
  return prompts;
}

export function queueReviews<T extends SkillReview>(due: T[], limit: number) {
  const remaining = [...due];
  const result: typeof remaining = [];
  while (remaining.length && result.length < limit) {
    const previous = result.at(-1)?.entry.id;
    const next = remaining.findIndex((item) => item.entry.id !== previous);
    result.push(remaining.splice(next < 0 ? 0 : next, 1)[0]);
  }
  return result;
}
