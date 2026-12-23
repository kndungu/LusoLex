import { availableSkills, isStudyReady, cardId, gradeAnswer, isListeningSkill, isSelfAssessment, makePrompt, type Review, type Skill, type Prompt } from './study';
import type { Entry, Pack } from './pack';
import type { StudySnapshot } from './db';
import { curatedTeachingProfile, teachingProfile } from './teaching';
export { teachingProfile } from './teaching';

export const tuitionStages = ['start', 'guided', 'interlude', 'first', 'second', 'day', 'week', 'flag'] as const;
export type TuitionStage = typeof tuitionStages[number];
export const isTuitionMarker = (review: Review) => Boolean(review.tuition && ['start', 'guided', 'interlude', 'flag'].includes(review.tuition));
export type LessonStage = 'explain' | 'first' | 'interlude' | 'second' | 'day' | 'week' | 'waiting-day' | 'waiting-week' | 'established' | 'flagged';
export type TuitionCase = { key: string; entry: Entry; pack: Pack; skill: Skill; stage: LessonStage; misses: Review[]; due?: number; previous: string; };
const DAY = 86_400_000;

export function tuitionCases(snapshot: StudySnapshot, now: Date, practiceAudio = false): TuitionCase[] {
  const entries = new Map<string, {entry: Entry; pack: Pack}[]>();
  const allPacks = [...snapshot.releases, ...snapshot.packs];
  for (const pack of allPacks) for (const entry of pack.entries) {
    const candidates = entries.get(entry.id) ?? [];
    candidates.push({ entry, pack }); entries.set(entry.id, candidates);
  }
  const history = new Map<string, Review[]>();
  const records = new Map([...snapshot.reviews, ...(snapshot.tuitionEvents ?? [])].map(r => [r.id, r]));
  for (const review of [...records.values()].sort((a,b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))) {
    if (isSelfAssessment(review.skill) || review.selfAssessed) continue;
    const key = cardId(review.entryId, review.skill);
    const rows = history.get(key) ?? [];
    rows.push(review); history.set(key, rows);
  }
  const cases: TuitionCase[] = [];
  for (const [key, rows] of history) {
    const skill = rows[0].skill;
    const source = entries.get(rows[0].entryId);
    if (!source) continue;
    // Prefer a locally available release that can actually produce the failed exercise.
    const candidate = [...source].reverse().find(({ entry, pack }) => {
      if (!isStudyReady(entry, pack) || !availableSkills(entry, pack.kind === 'practice' && practiceAudio, Boolean(pack.sourceContexts?.[entry.id]), pack.sourceAudioLocales?.[entry.id]).includes(skill)) return false;
      try { const prompt = makePrompt(entry, skill, pack); return !isListeningSkill(skill) || Boolean(prompt.audio || pack.kind === 'practice' && practiceAudio); }
      catch { return false; }
    });
    if (!candidate) continue;
    let latest: Review | undefined;
    for (const review of rows) {
      if (!review.tuition) continue;
      // Concurrent devices may finish the same screen. Follow one deterministic chain.
      if (review.tuition === 'start' || !review.tuitionPrevious || !latest || review.tuitionPrevious === latest.id) latest = review;
    }
    const errors = rows.filter(r => !r.tuition && (!latest || r.at > latest.at) && (!r.assisted || r.result !== 'correct'));
    const recent = errors.slice(-10);
    const misses = recent.filter(r => r.result !== 'correct');
    const qualifies = recent.slice(-5).filter(r => r.result !== 'correct').length >= 3 || misses.length >= 5;
    let stage: LessonStage | undefined;
    let due: number | undefined;
    if (latest) {
      switch (latest.tuition) {
        case 'start': stage = 'explain'; break;
        case 'guided': stage = 'first'; break;
        case 'first': stage = latest.result === 'correct' ? 'interlude' : 'explain'; break;
        case 'interlude': stage = 'second'; break;
        case 'second': case 'day':
          if (latest.result !== 'correct') { stage = 'explain'; break; }
          due = Date.parse(latest.at) + (latest.tuition === 'second' ? DAY : 7 * DAY);
          stage = latest.tuition === 'second' ? (now.getTime() >= due ? 'day' : 'waiting-day') : (now.getTime() >= due ? 'week' : 'waiting-week');
          break;
        case 'week': stage = latest.result === 'correct' ? 'established' : 'explain'; break;
        case 'flag': stage = 'flagged'; break;
      }
    }
    if (qualifies && (!stage || ['waiting-day','waiting-week','established'].includes(stage))) stage = 'explain';
    if (!stage) continue;
    cases.push({ ...candidate, key, skill, stage, misses: misses.length ? misses : rows.filter(r => !isTuitionMarker(r) && r.result !== 'correct').slice(-5), due, previous: latest?.id ?? rows.at(-1)!.id });
  }
  return cases.sort((a,b) => Number(!needsTuition(a)) - Number(!needsTuition(b)) || b.misses.length - a.misses.length || a.key.localeCompare(b.key));
}
export function needsTuition(item: TuitionCase) { return !['waiting-day','waiting-week','established','flagged'].includes(item.stage); }
export function tuitionPrompt(item: TuitionCase): Prompt {
  const { entry, pack, skill, stage } = item;
  const variant = stage === 'first' ? 0 : stage === 'second' ? 1 : stage === 'day' ? 2 : 3;
  const prompt = makePrompt(entry, skill, pack, { contextVariant: variant, repetition: variant });
  const examples = curatedTeachingProfile(entry).examples ?? [];
  const example = examples.length ? examples[variant % examples.length] : entry.example;
  if (example && variant > 0 && skill === 'meaning') return { ...prompt, cue: `${entry.lemma} · ${example.sentence}` };
  if (examples.length && skill === 'context') {
    const selected = examples[variant % examples.length];
    const pattern = selected.answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const cloze = selected.sentence.replace(new RegExp(`(?<![\\p{L}\\p{M}])${pattern}(?![\\p{L}\\p{M}])`, 'giu'), '______');
    return { ...prompt, cue: cloze, supporting: selected.translation, answers: [selected.answer], contextKind: 'additional' };
  }
  // Use typed recall. Picture prompts use the explicit semantic cue if the picture isn't available.
  if (prompt.format === 'picture') return { ...prompt, format: undefined, image: undefined, cue: entry.gloss };
  return { ...prompt, choices: undefined, imageChoices: undefined };
}
export function confusedEntry(item: TuitionCase, packs: Pack[]) {
  const answer = item.misses.at(-1)?.answer;
  if (!answer || gradeAnswer(answer, tuitionPrompt(item).answers) === 'correct') return undefined;
  return packs.flatMap(pack => pack.entries).find(entry => entry.id !== item.entry.id && entry.lemma !== item.entry.lemma &&
    gradeAnswer(answer, [entry.lemma, entry.gloss, ...entry.accepted]) === 'correct');
}
