import { createEmptyCard, fsrs, Rating, State } from 'ts-fsrs';
import type { Card, Grade } from 'ts-fsrs';
import type { Entry, Locale, Pack } from './pack';

export const skills = ['meaning', 'listening', 'listening-pt-PT', 'context', 'production'] as const;
export type Skill = typeof skills[number];
export function isListeningSkill(skill: Prompt['skill']): skill is 'listening' | 'listening-pt-PT' {
  return skill === 'listening' || skill === 'listening-pt-PT';
}
export type Result = 'correct' | 'near_miss' | 'incorrect';
export type Settings = { dailyNew: number; retention: number; timezone: string; spoilers: boolean };
export type Progress = {
  id: string; entryId: string; skill: Skill; algorithm: 'ts-fsrs/5.4.2'; card: Card;
  delayedRecall: boolean;
};
export type Introduction = { entryId: string; introducedAt: string };
export type Review = {
  id: string; entryId: string; skill: Skill; at: string; sessionId: string;
  answer: string; result: Result; rating: Grade; retention: number;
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
export const defaultSettings: Settings = { dailyNew: 40, retention: 0.9, timezone: fallbackZone, spoilers: false };
export const cardId = (entryId: string, skill: Skill) => `${entryId}:${skill}`;

export const skillLabels: Record<Skill | 'introduce', string> = {
  meaning: 'Meaning', listening: 'Listening', 'listening-pt-PT': 'PT-PT listening',
  context: 'Context', production: 'PT-PT production', introduce: 'New word',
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

export function schedule(entryId: string, skill: Skill, old: Progress | undefined, result: Result, rating: Grade, now: Date, retention: number): Progress {
  const card = old?.card ?? createEmptyCard<Card>(now);
  if (card.last_review && now < card.last_review) throw new Error('Review time predates the last review');
  const delayed = card.last_review !== undefined && now.getTime() - card.last_review.getTime() >= DAY;
  return {
    id: cardId(entryId, skill), entryId, skill, algorithm: 'ts-fsrs/5.4.2',
    card: scheduler(retention).next(card, now, rating).card,
    delayedRecall: result !== 'incorrect' && rating !== Rating.Again
      && (old?.delayedRecall === true || (delayed && result === 'correct')),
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

export function dailyPlan(pack: Pack, introductions: Introduction[], progress: Progress[], settings: Settings, now: Date, practiceAudio = false) {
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
      const due = state?.card.due ?? introduced.get(entry.id)!;
      return due <= now ? [{ entry, skill, due }] : [];
    })
  )).sort((a, b) => a.due.getTime() - b.due.getTime()
    || a.entry.id.localeCompare(b.entry.id) || skills.indexOf(a.skill) - skills.indexOf(b.skill));
  return { allowance, learnedToday, due, studyReady: entries.length,
    next: entries.filter((entry) => !introduced.has(entry.id)).slice(0, allowance) };
}

export type DueReview = ReturnType<typeof dailyPlan>['due'][number] & { pack: Pack };

export function globalDailyPlan(packs: Pack[], focus: Pack | undefined, introductions: Introduction[], progress: Progress[],
  settings: Settings, now: Date, practiceAudio = false) {
  const plans = packs.map((pack) => ({ pack, plan: dailyPlan(pack, introductions, progress, settings, now, practiceAudio) }));
  const unique = new Map<string, DueReview>();
  // Prefer the weekly focus for shared cards, then use a stable source order on every device.
  for (const { pack, plan } of [...plans].sort((a, b) => Number(b.pack.id === focus?.id) - Number(a.pack.id === focus?.id)
    || a.pack.id.localeCompare(b.pack.id))) {
    for (const item of plan.due) {
      const id = cardId(item.entry.id, item.skill);
      if (!unique.has(id)) unique.set(id, { ...item, pack });
    }
  }
  const due = [...unique.values()].sort((a, b) => a.due.getTime() - b.due.getTime()
    || a.entry.id.localeCompare(b.entry.id) || skills.indexOf(a.skill) - skills.indexOf(b.skill));
  const focusPlan = plans.find(({ pack }) => pack.id === focus?.id)?.plan;
  const learnedToday = introductions.filter(({ introducedAt }) => dayKey(new Date(introducedAt), settings.timezone) === dayKey(now, settings.timezone)).length;
  const allowance = Math.max(0, settings.dailyNew - learnedToday);
  // High review workloads slow introductions while still making space for the new song.
  const target = due.length >= 60 ? Math.ceil(settings.dailyNew / 4)
    : due.length >= 30 ? Math.ceil(settings.dailyNew / 2) : settings.dailyNew;
  const next = (focusPlan?.next ?? []).slice(0, Math.min(allowance, Math.max(0, target - learnedToday)));
  return { due, next, allowance, learnedToday, target, studyReady: focusPlan?.studyReady ?? 0 };
}

export function isStudyReady(entry: Entry, pack: Pick<Pack, 'kind'>): boolean {
  if (pack.kind === 'source') return entry.pos !== 'Unreviewed' && Boolean(entry.gloss.trim());
  if (pack.kind !== 'preview') return true;
  const { comparison, example, pronunciation, media } = entry;
  return Boolean(example && pronunciation && media.word_audio && media.example_audio
    && (media.image || media.no_image_reason)
    && (!comparison?.production || (comparison.pronunciation && comparison.word_audio && comparison.example_audio)));
}

export function availableSkills(entry: Entry, practiceAudio: boolean, sourceContext = false, audioLocale?: Locale): Skill[] {
  return skills.filter((skill) => {
    if (skill === 'listening') return audioLocale !== 'pt-PT' && Boolean(practiceAudio || entry.media.word_audio);
    if (skill === 'listening-pt-PT') return audioLocale === 'pt-PT' && Boolean(entry.media.word_audio);
    if (skill === 'context') return Boolean(entry.example || sourceContext);
    if (skill === 'production') return entry.comparison?.production === true;
    return true;
  });
}

function choices(entry: Entry, pack: Pack) {
  const answers = [entry.gloss, ...(entry.gloss_variants ?? [])];
  const variants = (entry.distractors ?? []).flatMap((id) => {
    const other = pack.entries.find((candidate) => candidate.id === id);
    if (!other || other.id === entry.id || other.pos !== entry.pos || other.lemma === entry.lemma) return [];
    return [other.gloss, ...(other.gloss_variants ?? [])].some((gloss) => gradeAnswer(gloss, answers) === 'correct')
      ? [] : [other.gloss];
  });
  const result = Array.from(new Map([entry.gloss, ...variants].map((gloss) => [normalize(gloss), gloss])).values());
  return result.length > 1 ? result.sort((a, b) => a.localeCompare(b, 'en')) : undefined;
}

export function makePrompt(entry: Entry, skill: Prompt['skill'], pack: Pack): Prompt {
  const { id: entryId, locale, example } = entry;
  const source = pack.sourceContexts?.[entryId];
  const observed = source ? source.text.slice(source.start, source.end) : entry.lemma;
  switch (skill) {
    case 'introduce':
      return { entryId, skill, locale: source ? pack.locale : locale, cue: observed, answers: [entry.gloss] };
    case 'meaning':
      return { entryId, skill, locale: source ? pack.locale : locale, cue: observed, answers: [entry.gloss, ...(entry.gloss_variants ?? [])], choices: choices(entry, pack) };
    case 'listening':
    case 'listening-pt-PT':
      return { entryId, skill, locale: pack.sourceAudioLocales?.[entryId] ?? locale,
        cue: entry.lemma, answers: [...new Set([entry.lemma, ...entry.accepted])], audio: entry.media.word_audio };
    case 'production':
      return { entryId, skill, locale: 'pt-PT', cue: entry.gloss, answers: [entry.comparison!.lemma, ...entry.comparison!.accepted] };
    case 'context': {
      if (source) {
        return { entryId, skill, locale: pack.locale,
          cue: source.text.slice(0, source.start) + '______' + source.text.slice(source.end),
          supporting: entry.gloss, answers: [observed] };
      }
      if (!example) throw new Error(`No study example for ${entryId}`);
      const pattern = example.answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const cloze = example.sentence.replace(new RegExp(`(?<![\\p{L}\\p{M}])${pattern}(?![\\p{L}\\p{M}])`, 'iu'), '______');
      return { entryId, skill, locale, cue: cloze, supporting: example.translation, answers: [example.answer] };
    }
  }
}

export function queueReviews<T extends ReturnType<typeof dailyPlan>['due'][number]>(due: T[], limit: number) {
  const remaining = [...due];
  const result: typeof remaining = [];
  while (remaining.length && result.length < limit) {
    const previous = result.at(-1)?.entry.id;
    const next = remaining.findIndex((item) => item.entry.id !== previous);
    result.push(remaining.splice(next < 0 ? 0 : next, 1)[0]);
  }
  return result;
}
