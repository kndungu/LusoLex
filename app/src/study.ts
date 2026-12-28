import { createEmptyCard, fsrs, Rating, State } from 'ts-fsrs';
import type { Card, Grade } from 'ts-fsrs';
import { missingCardRequirements } from './card-readiness.ts';
import type { TuitionStage } from './tuition';
import type { Entry, Locale, Pack } from './pack';
import { curatedTeachingProfile } from './teaching.ts';
import legacyExercises from '../../media/legacy-exercise-content.json' with { type: 'json' };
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
export type SentenceReview = { slowed?: boolean; sentenceId: string; at: string; rating: 1 | 2 | 3; retention: number };
export type ReviewSnooze = { count: number; at: string; until?: string; packIds?: string[] };
export const reviewSnoozeKey = "review-snooze:";
export type Settings = { reviewSnoozes?: Record<string, ReviewSnooze>; accent?: 'source' | 'pt-BR' | 'pt-PT' | 'both'; sentenceReviews?: Record<string, SentenceReview>; dailyNew: number; dailySentences?: number; sentenceCompletions?: Record<string, string>; retention: number; timezone: string; spoilers: boolean; activityGoals?: Record<string, number> };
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
  draft: string; hintLevel?: number; feedback?: Review; createdAt: string;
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

export function scheduler(retention: number) {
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

export function isSnoozed(settings: Settings, entryId: string, now: Date) {
  const item = settings.reviewSnoozes?.[entryId];
  return Boolean(item?.count && item.until && item.until > dayKey(now, settings.timezone));
}

export function snoozePriority(settings: Settings, entryId: string, now: Date) {
  const item = settings.reviewSnoozes?.[entryId];
  return Number(Boolean(item?.count && dayKey(new Date(item.at), settings.timezone) === dayKey(now, settings.timezone)));
}

export function nextReviewSnooze(settings: Settings, entryId: string, now: Date, packIds: string[]): ReviewSnooze {
  const previous = settings.reviewSnoozes?.[entryId];
  const count = Math.min(5, (previous?.count ?? 0) + 1);
  const delay = [0, 0, 1, 3, 7, 14][count];
  const date = new Date(dayKey(now, settings.timezone) + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + delay);
  return { count, at: now.toISOString(), packIds, ...(delay ? { until: date.toISOString().slice(0, 10) } : {}) };
}

export function mergeReviewSnoozes(previous: Settings['reviewSnoozes'], incoming: Settings['reviewSnoozes']) {
  const merged = { ...previous };
  for (const [id, item] of Object.entries(incoming ?? {})) {
    if (!merged[id] || item.at >= merged[id].at) merged[id] = item;
  }
  return merged;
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
  const due = entries.filter((entry) => introduced.has(entry.id) && !isSnoozed(settings, entry.id, now)).flatMap((entry) => (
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
  )).sort((a, b) => snoozePriority(settings, a.entry.id, now) - snoozePriority(settings, b.entry.id, now) || a.due.getTime() - b.due.getTime()
    || a.entry.id.localeCompare(b.entry.id) || skills.indexOf(a.skill) - skills.indexOf(b.skill));
  return { allowance, learnedToday, due: unrestricted ? due : limitNewSkills(due, progress, settings, now, introductions), studyReady: entries.length,
    next: entries.filter((entry) => !introduced.has(entry.id)).slice(0, allowance) };
}

export type SkillReview = { entry: Entry; skill: Skill; due: Date; newSkill: boolean; repetitions: number; lapses: number; learning: boolean };
export type DueReview = SkillReview & { pack: Pack };

export function globalDailyPlan(packs: Pack[], focus: Pack | undefined, introductions: Introduction[], progress: Progress[],
  settings: Settings, now: Date, practiceAudio = false) {
  const eligiblePacks = focus?.kind !== 'practice' && packs.some(pack => pack.kind !== 'practice') ? packs.filter(pack => pack.kind !== 'practice') : packs;
  const plans = eligiblePacks.map((pack) => ({ pack, plan: dailyPlan(pack, introductions, progress, settings, now, practiceAudio, true) }));
  const unique = new Map<string, DueReview>();
  // Prefer the weekly focus for shared cards, then use a stable source order on every device.
  for (const { pack, plan } of [...plans].sort((a, b) => Number(b.pack.id === focus?.id) - Number(a.pack.id === focus?.id)
    || a.pack.id.localeCompare(b.pack.id))) {
    for (const item of plan.due) {
      const id = cardId(item.entry.id, item.skill);
      if (!unique.has(id)) unique.set(id, { ...item, pack });
    }
  }
  const allDue = [...unique.values()].sort((a, b) => snoozePriority(settings, a.entry.id, now) - snoozePriority(settings, b.entry.id, now) || a.due.getTime() - b.due.getTime()
    || a.entry.id.localeCompare(b.entry.id) || skills.indexOf(a.skill) - skills.indexOf(b.skill));
  const due = limitNewSkills(allDue, progress, settings, now, introductions);
  const focusPlan = plans.find(({ pack }) => pack.id === focus?.id)?.plan;
  const learnedToday = introductions.filter(({ introducedAt }) => dayKey(new Date(introducedAt), settings.timezone) === dayKey(now, settings.timezone)).length;
  const allowance = Math.max(0, settings.dailyNew - learnedToday);
  const target = settings.dailyNew;
  const next = (focusPlan?.next ?? []).slice(0, allowance);
  // The suggestion is separate from the focus queue. Starting it never changes the weekly focus.
  const remaining = allowance - next.length;
  const reserved = new Set(next.map(entry => entry.id));
  const alternative = focus && remaining > 0 ? plans
    .filter(({pack}) => pack.id !== focus.id && pack.kind !== 'practice')
    .map(({pack, plan}) => ({pack, entries: plan.next.filter(entry => !reserved.has(entry.id)).slice(0, remaining)}))
    .filter(({entries}) => entries.length)
    .sort((a,b) => b.entries.length - a.entries.length || a.pack.entries.length - b.pack.entries.length
      || a.pack.id.localeCompare(b.pack.id))[0] : undefined;
  return { due, next, alternative, allowance, learnedToday, target, studyReady: focusPlan?.studyReady ?? 0 };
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
  return missingCardRequirements(entry, pack).length === 0;
}

export function canProduce(entry: Entry) {
  // Function words require a contextual cue. A bare English translation is often ambiguous.
  return /^(noun|verb|adjective|adverb|expression|interjection|numeral)$/i.test(entry.pos);
}

export function availableSkills(entry: Entry, practiceAudio: boolean, sourceContext = false, audioLocale?: Locale): Skill[] {
  const spokenLocale = audioLocale ?? entry.locale;
  const audio = Boolean(practiceAudio || entry.media.word_audio);
  return skills.filter((skill) => {
    if (skill === 'listening-meaning' && curatedTeachingProfile(entry).contextualMeaning) return spokenLocale === 'pt-BR' && Boolean(entry.example && (entry.media.example_audio || practiceAudio));
    if (skill === 'listening-meaning-pt-PT' && curatedTeachingProfile(entry).contextualMeaning) return spokenLocale === 'pt-PT' && Boolean(entry.example && (entry.media.example_audio || practiceAudio));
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
  const group = legacyExercises.contrastGroups.find((items) => items.includes(base));
  return (curatedTeachingProfile(entry).distractors ?? group ?? []).filter((item) => gradeAnswer(item, meaningAnswers(entry)) !== 'correct');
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

export function additionalExamples(entry: Entry): NonNullable<Entry['example']>[] {
  const profile = curatedTeachingProfile(entry);
  const legacy = legacyExercises.examples.filter(([lemma, gloss]) => lemma === entry.lemma && normalize(gloss) === normalize(entry.gloss))
    .map(([, , sentence, translation, answer]) => ({ sentence, translation, answer }));
  return [...new Map([...profile.examples ?? [], ...legacy].filter(example => example.sentence !== entry.example?.sentence)
    .map(example => [example.sentence, example])).values()];
}

export function additionalExample(entry: Entry): Entry['example'] {
  return additionalExamples(entry)[0];
}

function semanticCue(entry: Entry, repetition: number): Pick<Prompt, 'cue' | 'format'> | undefined {
  const profile = curatedTeachingProfile(entry);
  const legacy = (legacyExercises.definitions as Record<string, string[]>)[entry.lemma];
  const match = legacy && normalize(entry.gloss) === normalize(legacy[0]) ? legacy : [];
  const definition = profile.definition ?? match[1];
  const situation = profile.situation ?? match[2];
  if (repetition % 4 === 3 && situation) return { cue: situation, format: 'situation' };
  if (repetition % 4 === 2 && definition) return { cue: definition, format: 'definition' };
  return undefined;
}

export const pictureGlosses = new Set(legacyExercises.pictures);
export function pictureEligible(entry: Entry) {
  return curatedTeachingProfile(entry).pictureEligible ?? pictureGlosses.has(normalize(entry.gloss));
}

export function makePrompt(entry: Entry, skill: Prompt['skill'], pack: Pack, options: { scaffold?: boolean; contextVariant?: number; repetition?: number; spelling?: boolean; textChoices?: boolean } = {}): Prompt {
  const { id: entryId, locale, example } = entry;
  const source = pack.sourceContexts?.[entryId];
  const observed = source ? source.text.slice(source.start, source.end) : entry.lemma;
  const profile = curatedTeachingProfile(entry);
  if (example && profile.contextualMeaning && (skill === 'introduce' || skill === 'meaning' || isListeningMeaning(skill))) {
    const listening = isListeningMeaning(skill);
    const variants = [example, ...additionalExamples(entry)];
    const selected = listening || skill === 'introduce' ? example : variants[(options.contextVariant ?? 0) % variants.length];
    const form = profile.contextualAnswers?.find(item => normalize(item.form) === normalize(selected.answer));
    const accepted = form?.answers ?? meaningAnswers(entry);
    const contextualEntry = { ...entry, gloss: accepted[0], gloss_variants: accepted.slice(1) };
    return { entryId, skill, locale: listening ? pack.sourceAudioLocales?.[entryId] ?? locale : source ? pack.locale : locale,
      cue: skill === 'introduce' ? entry.lemma : listening ? selected.sentence : `${selected.answer} · ${selected.sentence}`,
      supporting: [listening ? `Give the meaning of the form of ${entry.lemma} in this sentence.` : `Give the meaning of “${selected.answer}” in this sentence.`, form?.cue].filter(Boolean).join(' '),
      answers: meaningAnswers(contextualEntry), reference: selected.answer,
      ...(listening ? { audio: entry.media.example_audio } : { choices: options.scaffold ? choices(contextualEntry, pack) : undefined }) };
  }
  if (example && profile.contextualProduction && skill === 'production-native') {
    const contexts = [example, ...additionalExamples(entry)];
    const selected = contexts[(options.contextVariant ?? options.repetition ?? 0) % contexts.length];
    const pattern = selected.answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const cloze = selected.sentence.replace(new RegExp(`(?<![\\p{L}\\p{M}])${pattern}(?![\\p{L}\\p{M}])`, 'giu'), '______');
    // Keep typed production tied to the form required by this specific sentence.
    return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale, cue: cloze,
      supporting: selected.translation, answers: [selected.answer], reference: selected.answer, format: 'grammar',
      contextKind: selected === example ? 'original' : 'additional' };
  }
  switch (skill) {
    case 'introduce':
      return { entryId, skill, locale: source ? pack.locale : locale, cue: observed, answers: [entry.gloss] };
    case 'meaning': {
      const result: Prompt = { entryId, skill, locale: source ? pack.locale : locale, cue: observed,
        answers: meaningAnswers(entry), choices: options.scaffold ? choices(entry, pack) : undefined };
      const image = imageForEntry(entry);
      if (options.scaffold && !options.textChoices && image && pictureEligible(entry)) {
        const distinct = new Map<string, { label: string; image: string }>();
        distinct.set(normalize(entry.gloss), { label: entry.gloss, image });
        for (const other of pack.entries) {
          const otherImage = imageForEntry(other);
          if (other.id === entryId || !otherImage || !pictureEligible(other) ||
            gradeAnswer(other.gloss, result.answers) === 'correct' || [...distinct.values()].some(({ image }) => image === otherImage)) continue;
          distinct.set(normalize(other.gloss), { label: other.gloss, image: otherImage });
          if (distinct.size === 4) break;
        }
        for (const [sense, visual] of Object.entries(sharedVisuals)) {
          if (distinct.size >= 4) break;
          const otherImage = 'shared-visual:' + visual.sha256;
          const label = visual.gloss;
          if (sense === entryId || !(curatedTeachingProfile({ id: sense }).pictureEligible ?? pictureGlosses.has(normalize(label))) || distinct.has(normalize(label)) ||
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
      if (repetition % 4 === 1 && image && pictureEligible(entry)) {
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
      const models = [example, ...additionalExamples(entry)].filter((value): value is NonNullable<Entry['example']> => Boolean(value));
      const model = models[(options.repetition ?? 0) % models.length];
      if (!model) throw new Error('Missing model example for ' + entryId);
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale,
        cue: entry.lemma, supporting: entry.gloss, answers: [model.sentence], reference: model.translation, contextKind: model === example ? 'original' : 'additional' };
    }
    case 'context': {
      const extras = additionalExamples(entry);
      const contexts = [source ? 'source' : undefined, example, ...extras].filter(Boolean);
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
      const collocation = extras.includes(selected as NonNullable<Entry['example']>) && (entry.pos.toLowerCase() === 'expression' ||
        Boolean(curatedTeachingProfile(entry).combinations?.some(combination => chosen.sentence.toLocaleLowerCase('pt').includes(combination.toLocaleLowerCase('pt')))));
      const format: ExerciseFormat | undefined = normalize(chosen.answer) !== normalize(entry.lemma) ? 'grammar'
        : collocation ? 'collocation' : undefined;
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale, cue: cloze,
        supporting: chosen.translation, answers: [chosen.answer], contextKind: extras.includes(selected as NonNullable<Entry['example']>) ? 'additional' : 'original', format };
    }
  }
}

export function refreshContextualPrompt(prompt: Prompt, entry: Entry, pack: Pack): Prompt {
  const profile = curatedTeachingProfile(entry);
  const contextual = profile.contextualMeaning && (prompt.skill === 'introduce' || prompt.skill === 'meaning' || isListeningMeaning(prompt.skill))
    || profile.contextualProduction && prompt.skill === 'production-native';
  if (!contextual || !entry.example || prompt.reference) return prompt;
  return { ...makePrompt(entry, prompt.skill, pack, { scaffold: Boolean(prompt.choices) }), packKey: prompt.packKey };
}

export function makeReviewPrompt(item: SkillReview, pack: Pack) {
  return makePrompt(item.entry, item.skill, pack, {
    // After a lapse, offer vetted recognition support occasionally. Independent recall remains primary.
    scaffold: item.skill === 'meaning' && (item.lapses > 0 || item.learning) && item.repetitions > 1 && item.repetitions % 3 === 0,
    textChoices: item.repetitions % 2 === 0, contextVariant: item.repetitions, repetition: item.repetitions, spelling: item.lapses > 0 && item.repetitions % 2 === 0,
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
