import { availableSkills, isStudyReady, cardId, gradeAnswer, isListeningSkill, isSelfAssessment, makePrompt, additionalExamples, isEnglishAnswer, isProduction, type Review, type Skill, type Prompt } from './study';
import type { Entry, Pack } from './pack';
import type { StudySnapshot } from './db';
import { curatedTeachingProfile, teachingProfile } from './teaching';
export { teachingProfile } from './teaching';

export const tuitionStages = ['start', 'diagnose', 'explain', 'guided-choice', 'guided', 'interlude', 'first', 'second', 'day', 'week', 'month', 'flag'] as const;
export type TuitionStage = typeof tuitionStages[number];
export const isTuitionMarker = (review: Review) => Boolean(review.tuition && ['start', 'diagnose', 'explain', 'guided-choice', 'guided', 'interlude', 'flag'].includes(review.tuition));
export type LessonStage = 'diagnose' | 'explain' | 'guide' | 'guide-context' | 'first' | 'interlude' | 'second' | 'day' | 'week' | 'waiting-day' | 'waiting-week' | 'month' | 'waiting-month' | 'established' | 'review-again' | 'flagged';
export type TuitionCase = { startedAt: string; key: string; entry: Entry; pack: Pack; skill: Skill; stage: LessonStage; misses: Review[]; retries: number; engagedAt: number; lastAttempt?: Review; due?: number; previous: string; };
export const manualStart = 'manual-v2';
export const manualRemove = 'removed-v2';
export const inQueue = (item: TuitionCase) => needsTuition(item) && !['day','week','month'].includes(item.stage);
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
    const key = review.entryId;
    const rows = history.get(key) ?? [];
    rows.push(review); history.set(key, rows);
  }
  const cases: TuitionCase[] = [];
  for (const [entryId, rows] of history) {
    // Older automatic lessons and legacy starts stay in history only.
    const root = rows.findLast(row => row.tuition === 'start' && [manualStart, manualRemove].includes(row.answer));
    if (root?.answer !== manualStart) continue;
    const skill = root.skill;
    const key = cardId(entryId, skill);
    const source = entries.get(rows[0].entryId);
    if (!source) continue;
    // Prefer a locally available release that can actually produce the failed exercise.
    const candidate = [...source].reverse().find(({ entry, pack }) => {
      if (!isStudyReady(entry, pack) || !availableSkills(entry, pack.kind === 'practice' && practiceAudio, Boolean(pack.sourceContexts?.[entry.id]), pack.sourceAudioLocales?.[entry.id]).includes(skill)) return false;
      try { const prompt = makePrompt(entry, skill, pack); return !isListeningSkill(skill) || Boolean(prompt.audio || pack.kind === 'practice' && practiceAudio); }
      catch { return false; }
    });
    if (!candidate) continue;
    // Follow parent links, so sibling transitions from concurrently open devices cannot
    // cause a completed lesson to jump backwards when timestamp order differs.
    const events = rows.filter(review => review.tuition);
    let chain: Review[] = [root];
    const paths = [[root]];
    while (paths.length) {
      const path = paths.pop()!;
      const parent = path.at(-1)!;
      const preferred = chain.at(-1)!;
      if (path.length > chain.length || path.length === chain.length &&
          (parent.at > preferred.at || parent.at === preferred.at && parent.id > preferred.id)) chain = path;
      for (const child of events.filter(review => review.tuitionPrevious === parent.id && !path.includes(review))) {
        paths.push([...path, child]);
      }
    }
    const latest = chain.at(-1);
    const misses = rows.filter(r => !r.tuition && r.skill === skill && r.result !== 'correct').slice(-5);
    let stage: LessonStage | undefined;
    let due: number | undefined;
    if (latest) {
      switch (latest.tuition) {
        case 'start': stage = 'diagnose'; break;
        case 'diagnose': stage = 'explain'; break;
        case 'explain': stage = 'guide'; break;
        case 'guided-choice': stage = 'guide-context'; break;
        case 'guided': stage = 'first'; break;
        case 'first': stage = latest.result === 'correct' ? 'interlude' : 'explain'; break;
        case 'interlude': stage = 'second'; break;
        case 'second': case 'day':
          if (latest.result !== 'correct' && latest.tuition === 'second') { stage = 'explain'; break; }
          due = Date.parse(latest.at) + (latest.tuition === 'second' ? DAY : 7 * DAY);
          stage = latest.tuition === 'second' ? (now.getTime() >= due ? 'day' : 'waiting-day') : (now.getTime() >= due ? 'week' : 'waiting-week');
          break;
        case 'week':
          due = Date.parse(latest.at) + 30 * DAY;
          stage = now.getTime() >= due ? 'month' : 'waiting-month';
          break;
        case 'month': stage = latest.result === 'correct' ? 'established' : 'review-again'; break;
        case 'flag': stage = 'flagged'; break;
      }
    }
    if (!stage) continue;
    cases.push({ ...candidate, startedAt: root.at, key, skill, stage, misses: misses.length ? misses : rows.filter(r => !isTuitionMarker(r) && r.result !== 'correct').slice(-5), engagedAt: latest ? Date.parse(latest.at) : 0, retries: chain.filter(r => !isTuitionMarker(r) && r.result !== 'correct').length, lastAttempt: latest && !isTuitionMarker(latest) ? latest : undefined, due, previous: latest?.id ?? rows.at(-1)!.id });
  }
  return cases.sort((a,b) => Number(!needsTuition(a)) - Number(!needsTuition(b)) || a.engagedAt - b.engagedAt || b.misses.length - a.misses.length || a.key.localeCompare(b.key));
}
export function needsTuition(item: TuitionCase) { return !['waiting-day','waiting-week','waiting-month','established','review-again','flagged'].includes(item.stage); }
export function tuitionPrompt(item: TuitionCase): Prompt {
  const { entry, pack, stage } = item;
  // A dialect comparison belongs to regular practice. Keep the lesson rooted in
  // the dictionary entry, including lessons originally opened from a comparison.
  const targetSkill = item.skill === 'production' ? 'production-native' : item.skill;
  const alternate = targetSkill === 'meaning' ? 'production-native' : 'meaning';
  const skill = stage === 'second' && availableSkills(entry, false).includes(alternate) ? alternate : targetSkill;
  const variant = (stage === 'second' || stage === 'interlude' || stage === 'guide-context' ? 1 : stage === 'day' ? 2 : stage === 'week' ? 3 : stage === 'month' ? 4 : 0) + item.retries;
  const prompt = makePrompt(entry, skill, pack, { contextVariant: variant, repetition: variant });
  const examples = [entry.example, ...additionalExamples(entry)].filter((value): value is NonNullable<Entry['example']> => Boolean(value));
  const example = examples[variant % examples.length];
  if (example && variant > 0 && skill === 'meaning' && !curatedTeachingProfile(entry).contextualMeaning) return { ...prompt, cue: `${entry.lemma} · ${example.sentence}` };
  if (examples.length && skill === 'context') {
    const selected = examples[variant % examples.length];
    const pattern = selected.answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const cloze = selected.sentence.replace(new RegExp(`(?<![\\p{L}\\p{M}])${pattern}(?![\\p{L}\\p{M}])`, 'giu'), '______');
    return { ...prompt, cue: cloze, supporting: selected.translation, answers: [selected.answer], contextKind: selected === entry.example ? 'original' : 'additional' };
  }
  // Use typed recall. Picture prompts use the explicit semantic cue if the picture isn't available.
  if (prompt.format === 'picture') return { ...prompt, format: undefined, image: undefined, cue: entry.gloss };
  return { ...prompt, choices: undefined, imageChoices: undefined };
}
export function confusedEntry(item: TuitionCase, packs: Pack[]) {
  const answer = item.misses.at(-1)?.answer;
  if (!answer || gradeAnswer(answer, tuitionPrompt(item).answers) === 'correct') return undefined;
  return packs.flatMap(pack => pack.entries).find(entry => entry.id !== item.entry.id &&
    gradeAnswer(answer, [entry.lemma, entry.gloss, ...entry.accepted]) === 'correct');
}

export function tuitionGuidance(entry: Entry, skill: Skill, attempt = 0): { label: string; text: string } {
  const profile = curatedTeachingProfile(entry);
  const spelling = { label: 'Sound and spelling', text: profile.syllables ? `Break it into ${profile.syllables}${profile.stress ? `, stressing ${profile.stress}` : ''}. Say each syllable and rejoin them.` : `Listen for each syllable, then compare the written form “${entry.lemma}”. Pay attention to accents and letter order.` };
  const association = { label: 'Meaning connection', text: profile.memoryAid ?? profile.definition ?? `Picture a situation where you would use “${entry.lemma}” to mean “${entry.gloss}”.` };
  const context = additionalExamples(entry);
  const examples = context.length ? context : entry.example ? [entry.example] : [];
  const example = examples[attempt % examples.length];
  const contextual = { label: 'Use it in context', text: example ? `${example.sentence} — ${example.translation}` : `Use “${entry.lemma}” in a short sentence about your own life.` };
  const grammar = { label: 'Grammar and usage', text: profile.grammar ?? entry.usage_note ?? `Notice the role of “${entry.lemma}” as a ${entry.pos.toLowerCase()} in the example.` };
  const curated = (profile.hints ?? []).filter(hint => !hint.startsWith('The dictionary form begins')).map(text => ({ label: 'Memory strategy', text }));
  const contrast = (profile.confusions ?? []).map(confusion => ({ label: 'Tell these apart', text: `${confusion.lemma} — ${confusion.meaning}. ${confusion.distinction}` }));
  const combination = profile.combinations?.length ? [{ label: 'Word combination', text: `Practise the phrase “${profile.combinations[attempt % profile.combinations.length]}”.` }] : [];
  const priority = isListeningSkill(skill) ? (isEnglishAnswer(skill) ? [association, spelling] : [spelling, contextual])
    : skill === 'context' || isProduction(skill) ? [contextual, grammar] : [association, contextual];
  const hints = [...new Map([...priority, ...contrast, ...curated, ...combination, spelling, association, grammar, contextual].map(hint => [hint.text, hint])).values()];
  return hints[attempt % hints.length];
}

export function tuitionStageNumber(stage: LessonStage) {
  switch (stage) {
    case 'diagnose': return 1;
    case 'explain': return 2;
    case 'guide': case 'guide-context': return 3;
    case 'first': case 'interlude': return 4;
    default: return 5;
  }
}

export function tuitionGuidedPrompt(item: TuitionCase): Prompt {
  const { entry, pack, skill, stage } = item;
  if (stage === 'guide-context' || stage === 'interlude') {
    if (availableSkills(entry, false, Boolean(pack.sourceContexts?.[entry.id]), pack.sourceAudioLocales?.[entry.id]).includes('context')) {
      return makePrompt(entry, 'context', pack, { contextVariant: item.retries + (stage === 'interlude' ? 2 : 1) });
    }
  }
  if (skill === 'meaning') return makePrompt(entry, skill, pack, { scaffold: true, textChoices: true });
  if (isListeningSkill(skill) && !isEnglishAnswer(skill)) return makePrompt(entry, skill, pack, { spelling: true });
  return tuitionPrompt(item);
}

export function tuitionTransition(stage: LessonStage): TuitionStage | undefined {
  switch (stage) {
    case 'diagnose': case 'explain': case 'first': case 'interlude': case 'second': case 'day': case 'week': case 'month': return stage;
    case 'guide': return 'guided-choice';
    case 'guide-context': return 'guided';
    default: return undefined;
  }
}

export function tuitionDiagnosis(item: TuitionCase, confused?: Entry) {
  const miss = item.misses.at(-1);
  const unaccented = (value: string) => value.normalize('NFD').replace(/\p{M}/gu,'').trim().toLocaleLowerCase('pt');
  const accentContrast = miss?.answer && tuitionPrompt(item).answers.some(answer => unaccented(answer) === unaccented(miss.answer) && gradeAnswer(miss.answer, [answer]) !== 'correct');
  if (miss?.result === 'near_miss' || accentContrast) return { title: 'Spelling and accents', detail: 'Find the missing or different accent and practise the spelling in context.' };
  if (confused) return { title: 'Similar vocabulary', detail: 'Compare the two meanings and notice the difference in a fresh example.' };
  if (isListeningSkill(item.skill)) return isEnglishAnswer(item.skill)
    ? { title: 'Understanding spoken Portuguese', detail: 'Listen to the sound, connect it to the meaning, and retrieve it again without seeing the written word.' }
    : { title: 'Sound to spelling', detail: 'Listen to syllables and stress, then reconstruct the written word.' };
  if (item.skill === 'context') return { title: 'Grammar and context', detail: 'Read the whole sentence and identify which grammatical form fits the gap.' };
  if (isProduction(item.skill)) return { title: 'Finding the Portuguese word', detail: 'Connect the meaning to a useful situation and practise retrieving the Portuguese form.' };
  return { title: 'Remembering the meaning', detail: 'Connect the word to an example or association, then retrieve its meaning independently.' };
}
