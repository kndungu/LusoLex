import { createEmptyCard, fsrs, Rating, State } from 'ts-fsrs';
import type { Card, Grade } from 'ts-fsrs';
import type { TuitionStage } from './tuition';
import type { Entry, Locale, Pack } from './pack';
import sharedVisualCatalog from '../../media/shared-visuals.json' with { type: 'json' };

const sharedVisuals: Record<string, { sha256: string; gloss: string; word: string; supersedes?: string[] }> = sharedVisualCatalog.entries;
export function sharedVisualDigest(id: string) {
  const match = /^shared-visual:([a-f0-9]{64})$/.exec(id);
  if (!match) return undefined;
  const previous = match[1];
  return Object.values(sharedVisuals).find((visual) => visual.supersedes?.includes(previous))?.sha256 ?? previous;
}
export function imageForEntry(entry: Entry) {
  const visual = sharedVisuals[entry.id];
  return entry.media.image ?? (visual ? 'shared-visual:' + visual.sha256 : undefined);
}

export const skills = ['meaning', 'listening', 'listening-pt-PT', 'context', 'production', 'listening-meaning', 'listening-meaning-pt-PT', 'production-native', 'sentence-listening', 'sentence-listening-pt-PT', 'pronunciation', 'pronunciation-pt-PT', 'sentence-production'] as const;
export type Skill = typeof skills[number];
export function isListeningSkill(skill: Prompt['skill']) {
  return skill === 'listening' || skill === 'listening-pt-PT' || isListeningMeaning(skill) || isSentenceListening(skill);
}
export function isListeningMeaning(skill: Prompt['skill']) {
  return skill === 'listening-meaning' || skill === 'listening-meaning-pt-PT';
}
export const isSentenceListening = (skill: Prompt['skill']) => skill === 'sentence-listening' || skill === 'sentence-listening-pt-PT';
export const isPronunciation = (skill: Prompt['skill']) => skill === 'pronunciation' || skill === 'pronunciation-pt-PT';
export const isSelfAssessment = (skill: Prompt['skill']) => isSentenceListening(skill) || isPronunciation(skill) || skill === 'sentence-production';
export const exerciseFormats = ['picture', 'picture-recognition', 'definition', 'situation', 'spelling', 'grammar', 'collocation', 'shadowing'] as const;
export type ExerciseFormat = typeof exerciseFormats[number];
export const contextKinds = ['source', 'original', 'additional'] as const;
export type ContextKind = typeof contextKinds[number];
export const isEnglishAnswer = (skill: Prompt['skill']) => skill === 'meaning' || isListeningMeaning(skill) || isSentenceListening(skill);
export const isProduction = (skill: Prompt['skill']) => skill === 'production' || skill === 'production-native';
export type Result = 'correct' | 'near_miss' | 'incorrect';
export type Settings = { dailyNew: number; retention: number; timezone: string; spoilers: boolean; activityGoals?: Record<string, number> };
export type Progress = {
  id: string; entryId: string; skill: Skill; algorithm: 'ts-fsrs/5.4.2'; card: Card;
  delayedRecall: boolean;
  firstReviewAt?: string;
};
export type Introduction = { entryId: string; introducedAt: string };
export type Review = {
  id: string; entryId: string; skill: Skill; at: string; sessionId: string;
  answer: string; result: Result; rating: Grade; retention: number; assisted?: boolean; selfAssessed?: boolean; contextKind?: ContextKind; tuition?: TuitionStage; tuitionPrevious?: string;
};
export type Prompt = {
  entryId: string; skill: Skill | 'introduce'; locale: Locale;
  cue: string; supporting?: string; answers: string[]; choices?: string[]; audio?: string; packKey?: string; format?: ExerciseFormat; contextKind?: ContextKind; image?: string; imageChoices?: { label: string; image: string }[]; reference?: string;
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
  'sentence-listening': 'Sentence listening', 'sentence-listening-pt-PT': 'PT-PT sentence listening',
  pronunciation: 'Pronunciation practice', 'pronunciation-pt-PT': 'PT-PT pronunciation practice',
  'sentence-production': 'Sentence production',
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

export function recalledSkills(states: Progress[], now: Date, selected: readonly Skill[], target = 0.9) {
  const retention = scheduler(target);
  return new Set(states.filter((state) => selected.includes(state.skill) && !isSelfAssessment(state.skill)
    && state.delayedRecall && state.card.state === State.Review
    && retention.get_retrievability(state.card, now, false) >= target).map((state) => state.entryId));
}

export function recalledMeanings(states: Progress[], now: Date, target = 0.9) {
  return recalledSkills(states, now, ['meaning'], target);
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
      if (isSelfAssessment(skill) && !state && !states.get(cardId(entry.id, 'meaning'))?.delayedRecall) return [];
      const delay = skill === 'meaning' ? 0 : isListeningMeaning(skill) ? 1 :
        isProduction(skill) ? 2 : isSelfAssessment(skill) ? 7 : 3;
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
    && (imageForEntry(entry) || media.no_image_reason)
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
    if (isSentenceListening(skill)) return Boolean(entry.example && (entry.media.example_audio || practiceAudio)) &&
      (skill === 'sentence-listening-pt-PT' ? spokenLocale === 'pt-PT' : spokenLocale === 'pt-BR');
    if (isPronunciation(skill)) return audio &&
      (skill === 'pronunciation-pt-PT' ? spokenLocale === 'pt-PT' : spokenLocale === 'pt-BR');
    if (skill === 'sentence-production') return canProduce(entry) && Boolean(entry.example || additionalExample(entry));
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
  ['bandeira', 'flag', 'As bandeiras estão no mastro.', 'The flags are on the flagpole.', 'bandeiras'],
  ['mundo', 'world', 'Quero conhecer o mundo.', 'I want to see the world.', 'mundo'],
  ['verdade', 'truth', 'Ele disse a verdade.', 'He told the truth.', 'verdade'],
  ['esperança', 'hope', 'Ainda temos esperança.', 'We still have hope.', 'esperança'],
  ['fé', 'faith', 'Ela tem muita fé.', 'She has a lot of faith.', 'fé'],
  ['vitória', 'victory', 'Todos celebraram duas vitórias.', 'Everyone celebrated two victories.', 'vitórias'],
  ['gritar', 'to shout', 'Não é preciso gritar.', 'There is no need to shout.', 'gritar'],
  ['cantar', 'to sing', 'Gostamos de cantar juntos.', 'We like to sing together.', 'cantar'],
  ['aprender', 'to learn', 'Quero aprender mais.', 'I want to learn more.', 'aprender'],
  ['ouvir', 'to hear', 'Ontem ouvi a música.', 'I heard the music yesterday.', 'ouvi'],
  ['ver', 'to see', 'Ontem vi o mar.', 'I saw the sea yesterday.', 'vi'],
  ['fazer', 'to do', 'Ontem fiz o trabalho.', 'I did the work yesterday.', 'fiz'],
  ['dizer', 'to say', 'Ela disse a verdade.', 'She told the truth.', 'disse'],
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
  ['ser', 'to be', 'O jogo foi difícil.', 'The game was difficult.', 'foi'],
  ['ir', 'to go', 'Ontem fomos ao estádio.', 'We went to the stadium yesterday.', 'fomos'],
  ['poder', 'can', 'Ela pode vir amanhã.', 'She can come tomorrow.', 'pode'],
  ['fazer', 'to do or perform', 'Ontem fiz o trabalho.', 'I did the work yesterday.', 'fiz'],
  ['querer', 'to want', 'Eles querem jogar.', 'They want to play.', 'querem'],
  ['falar', 'to talk; to speak', 'Eles falam muito.', 'They talk a lot.', 'falam'],
  ['dar um jeito', 'to sort it out; find a way', 'Vou dar um jeito nisso.', 'I will find a way to sort that out.', 'dar um jeito'],
  ['dar um jeito', 'find a way', 'Vou dar um jeito nisso.', 'I will find a way to sort that out.', 'dar um jeito'],
  ['atenção', 'attention', 'Presta atenção ao aviso.', 'Pay attention to the warning.', 'atenção'],
  ['decisão', 'decision', 'Temos de tomar uma decisão.', 'We need to make a decision.', 'decisão'],
  ['medo', 'fear', 'Ela tem medo do escuro.', 'She is afraid of the dark.', 'medo'],
  ['saudade', 'longing', 'Sinto saudade de casa.', 'I miss home.', 'saudade'],
  ['jeito', 'way', 'Vamos encontrar um jeito de resolver isso.', 'We will find a way to solve it.', 'jeito'],
];

export function additionalExample(entry: Entry): Entry['example'] {
  const match = addedExamples.find(([lemma, gloss]) => lemma === entry.lemma && normalize(gloss) === normalize(entry.gloss));
  if (!match) return undefined;
  const [, , sentence, translation, answer] = match;
  return { sentence, translation, answer };
}

const definitions: Record<string, [string, string, string?]> = {
  'praia': ['beach', 'Lugar junto ao mar onde as pessoas podem nadar.', 'You want to spend a sunny afternoon by the sea. Name the place.'],
  'coração': ['heart', 'Órgão que faz circular o sangue pelo corpo.', 'You feel it beating faster after a run. Name the organ.'],
  'bandeira': ['flag', 'Pano com cores ou símbolos que representa um país ou um grupo.', 'Supporters wave a cloth with their club colours. Name that object.'],
  'janela': ['window', 'Abertura na parede que deixa entrar luz e ar.', 'The room is hot. Open the glass-covered opening in the wall. Name it.'],
  'chuva': ['rain', 'Água que cai das nuvens.'],
  'mercado': ['market', 'Lugar onde se compram e vendem produtos.'],
  'leão': ['lion', 'Grande felino que vive em África.'],
  'escola': ['school', 'Lugar onde as pessoas vão para aprender.'],
  'cantar': ['to sing', 'Fazer música com a voz.'],
  'gritar': ['to shout', 'Falar ou chamar alguém com a voz muito alta.', 'Someone is far away and cannot hear you. What do you do with your voice?'],
  'aprender': ['to learn', 'Adquirir um conhecimento ou uma habilidade nova.'],
  'verdade': ['truth', 'Aquilo que corresponde aos factos ou fatos.'],
  'dar um jeito': ['find a way', 'Encontrar uma solução para um problema.', 'A problem has come up. Recall the informal expression for finding a way to solve it.'],
  'esperança': ['hope', 'Sentimento de que algo bom pode acontecer.'],
  'água': ['water', 'Líquido que bebemos quando temos sede.'],
  'ano': ['year', 'Período de doze meses.'],
  'avião': ['airplane', 'Meio de transporte que voa e tem asas.'],
  'banana': ['banana', 'Fruta comprida, geralmente amarela quando madura.'],
  'boca': ['mouth', 'Parte do rosto por onde comemos e falamos.'],
  'bola': ['ball used in play', 'Objeto redondo usado em muitos jogos.'],
  'braço': ['arm', 'Membro superior entre o ombro e a mão.'],
  'caminhão': ['truck', 'Veículo grande utilizado para transportar cargas.'],
  'camisa': ['shirt', 'Peça de roupa que cobre o tronco, normalmente com mangas.'],
  'carro': ['car', 'Veículo de quatro rodas usado para transportar pessoas.'],
  'casa': ['house or home', 'Edifício ou lugar onde alguém vive.'],
  'dedo': ['finger', 'Uma das cinco partes da mão.'],
  'dinheiro': ['money', 'Aquilo que usamos para pagar produtos e serviços.'],
  'foto': ['photograph', 'Imagem captada por uma câmara ou câmera.'],
  'fotógrafo': ['photographer', 'Pessoa cujo trabalho é tirar fotografias.'],
  'galinha': ['hen', 'Ave doméstica que põe ovos.'],
  'hospital': ['hospital', 'Lugar onde pessoas doentes recebem cuidados médicos.'],
  'mão': ['hand', 'Parte do corpo na extremidade do braço.'],
  'máquina': ['camera', 'Aparelho usado para tirar fotografias.'],
  'ônibus': ['bus', 'Veículo grande de transporte coletivo.'],
  'padaria': ['bakery', 'Estabelecimento onde se faz ou vende pão.'],
  'pé': ['foot', 'Parte inferior do corpo que apoia o peso ao andar.'],
  'peixe': ['fish', 'Animal que vive na água e respira geralmente por brânquias.'],
  'porta': ['door', 'Parte móvel que permite entrar ou sair de um espaço.'],
  'presente': ['gift', 'Objeto oferecido a outra pessoa.'],
  'relógio': ['watch', 'Objeto usado no pulso para ver as horas.'],
  'roupa': ['clothing', 'Conjunto de peças que usamos para vestir o corpo.'],
  'rua': ['street', 'Via pública por onde circulam pessoas e veículos.'],
  'vitória': ['victory', 'Resultado de quem vence uma competição.', 'Your team wins the final. Name the result.'],
};

function semanticCue(entry: Entry, repetition: number): Pick<Prompt, 'cue' | 'format'> | undefined {
  const match = definitions[entry.lemma];
  if (!match || normalize(entry.gloss) !== normalize(match[0])) return undefined;
  if (repetition % 4 === 3 && match[2]) return { cue: match[2], format: 'situation' };
  if (repetition % 4 === 2) return { cue: match[1], format: 'definition' };
  return undefined;
}

export const pictureGlosses = new Set(['beach', 'heart', 'flag', 'window', 'market', 'lion', 'horse', 'dog', 'cat', 'car', 'bus', 'book', 'house', 'cup', 'door', 'photographer', 'world', 'water', 'airplane', 'banana', 'mouth', 'ball used in play', 'arm', 'truck', 'shirt', 'house or home', 'finger', 'money', 'school', 'photograph', 'hen', 'hospital', 'hand', 'camera', 'bakery', 'foot', 'fish', 'gift', 'watch', 'clothing', 'street', 'sword', 'emblem']);

export function makePrompt(entry: Entry, skill: Prompt['skill'], pack: Pack, options: { scaffold?: boolean; contextVariant?: number; repetition?: number; spelling?: boolean } = {}): Prompt {
  const { id: entryId, locale, example } = entry;
  const source = pack.sourceContexts?.[entryId];
  const observed = source ? source.text.slice(source.start, source.end) : entry.lemma;
  switch (skill) {
    case 'introduce':
      return { entryId, skill, locale: source ? pack.locale : locale, cue: observed, answers: [entry.gloss] };
    case 'meaning': {
      const result: Prompt = { entryId, skill, locale: source ? pack.locale : locale, cue: observed,
        answers: meaningAnswers(entry), choices: options.scaffold ? choices(entry, pack) : undefined };
      const image = imageForEntry(entry);
      if (options.scaffold && image && pictureGlosses.has(normalize(entry.gloss))) {
        const distinct = new Map<string, { label: string; image: string }>();
        distinct.set(normalize(entry.gloss), { label: entry.gloss, image });
        for (const other of pack.entries) {
          const otherImage = imageForEntry(other);
          if (other.id === entryId || !otherImage || !pictureGlosses.has(normalize(other.gloss)) ||
            gradeAnswer(other.gloss, result.answers) === 'correct' || [...distinct.values()].some(({ image }) => image === otherImage)) continue;
          distinct.set(normalize(other.gloss), { label: other.gloss, image: otherImage });
          if (distinct.size === 4) break;
        }
        for (const [sense, visual] of Object.entries(sharedVisuals)) {
          if (distinct.size >= 4) break;
          const otherImage = 'shared-visual:' + visual.sha256;
          const label = visual.gloss;
          if (sense === entryId || !pictureGlosses.has(normalize(label)) || distinct.has(normalize(label)) ||
            gradeAnswer(label, result.answers) === 'correct' || [...distinct.values()].some(({ image }) => image === otherImage)) continue;
          distinct.set(normalize(label), { label, image: otherImage });
        }
        if (distinct.size >= 3) {
          const imageChoices = [...distinct.values()].sort((a, b) => a.label.localeCompare(b.label));
          return { ...result, choices: imageChoices.map(({ label }) => label), imageChoices, format: 'picture-recognition' };
        }
      }
      return result;
    }
    case 'listening-meaning':
    case 'listening-meaning-pt-PT':
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale,
        cue: entry.lemma, answers: meaningAnswers(entry), audio: entry.media.word_audio };
    case 'listening':
    case 'listening-pt-PT':
      const spelling = withoutMarks(entry.lemma);
      const answers = [...new Set([entry.lemma, ...entry.accepted])];
      const contrast = options.spelling && spelling !== entry.lemma && gradeAnswer(spelling, answers) !== 'correct';
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale,
        cue: entry.lemma, answers, audio: entry.media.word_audio,
        ...(contrast ? { format: 'spelling' as const, choices: [entry.lemma, spelling].sort((a, b) => a.localeCompare(b, 'pt')) } : {}) };
    case 'production-native': {
      const dialect = pack.sourceAudioLocales?.[entryId] ?? locale;
      const supporting = entry.example?.translation ? entry.pos + ' · ' + entry.example.translation : entry.pos;
      const repetition = options.repetition ?? 0;
      const base = { entryId, skill, locale: dialect, cue: entry.gloss, supporting, answers: [...new Set([entry.lemma, ...entry.accepted])] };
      const image = imageForEntry(entry);
      if (repetition % 4 === 1 && image && pictureGlosses.has(normalize(entry.gloss))) {
        return { ...base, cue: '', supporting: entry.pos, format: 'picture', image };
      }
      const variant = semanticCue(entry, repetition);
      return variant ? { ...base, ...variant, supporting: entry.pos } : base;
    }
    case 'production':
      return { entryId, skill, locale: 'pt-PT', cue: entry.gloss, answers: [entry.comparison!.lemma, ...entry.comparison!.accepted] };
    case 'sentence-listening':
    case 'sentence-listening-pt-PT':
      if (!example) throw new Error('Missing spoken example for ' + entryId);
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale,
        cue: example.sentence, audio: entry.media.example_audio, answers: [example.translation], reference: example.sentence };
    case 'pronunciation':
    case 'pronunciation-pt-PT': {
      const shadowing = (options.repetition ?? 0) % 2 === 1 && example && entry.media.example_audio;
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale,
        cue: shadowing ? example.sentence : entry.lemma, audio: shadowing ? entry.media.example_audio : entry.media.word_audio,
        answers: [shadowing ? example.sentence : entry.lemma], supporting: shadowing ? example.translation : entry.pronunciation?.ipa,
        ...(shadowing ? { format: 'shadowing' as const } : {}) };
    }
    case 'sentence-production': {
      const model = additionalExample(entry) ?? example;
      if (!model) throw new Error('Missing model example for ' + entryId);
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale,
        cue: entry.lemma, supporting: entry.gloss, answers: [model.sentence], reference: model.translation, contextKind: additionalExample(entry) ? 'additional' : 'original' };
    }
    case 'context': {
      const extra = additionalExample(entry);
      const contexts = [source ? 'source' : undefined, example, extra].filter(Boolean);
      const selected = contexts[(options.contextVariant ?? 0) % contexts.length];
      if (selected === 'source' && source) {
        return { entryId, skill, locale: pack.locale,
          cue: source.text.slice(0, source.start) + '______' + source.text.slice(source.end),
          supporting: entry.gloss, answers: [observed], contextKind: 'source', ...(normalize(observed) !== normalize(entry.lemma) ? { format: 'grammar' as const } : {}) };
      }
      const chosen = typeof selected === 'object' ? selected : example;
      if (!chosen) throw new Error(`No study example for ${entryId}`);
      const pattern = chosen.answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const cloze = chosen.sentence.replace(new RegExp(`(?<![\\p{L}\\p{M}])${pattern}(?![\\p{L}\\p{M}])`, 'giu'), '______');
      const collocation = selected === extra && (entry.pos.toLowerCase() === 'expression' ||
        ['atenção', 'decisão', 'medo', 'saudade', 'jeito', 'verdade', 'esperança', 'fé'].includes(entry.lemma));
      const format: ExerciseFormat | undefined = normalize(chosen.answer) !== normalize(entry.lemma) ? 'grammar'
        : collocation ? 'collocation' : undefined;
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale, cue: cloze,
        supporting: chosen.translation, answers: [chosen.answer], contextKind: selected === extra ? 'additional' : 'original', format };
    }
  }
}

export function makeReviewPrompt(item: SkillReview, pack: Pack) {
  return makePrompt(item.entry, item.skill, pack, {
    // After a lapse, offer vetted recognition support occasionally. Independent recall remains primary.
    scaffold: item.skill === 'meaning' && (item.lapses > 0 || item.learning) && item.repetitions > 1 && item.repetitions % 3 === 0,
    contextVariant: item.repetitions, repetition: item.repetitions, spelling: item.lapses > 0 && item.repetitions % 2 === 0,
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
