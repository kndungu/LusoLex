import { studiedIds } from './progress-model';
import type { StudySnapshot } from './db';
import { availableSkills, cardId, dailyPlan, dayKey, globalDailyPlan, isStudyReady, isSelfAssessment, recalledMeanings, recalledSkills, skills, type Skill } from './study';

const dayMs = 86_400_000;

export const learningDimensions = [
  { id: 'reading', label: 'Reading', skills: ['meaning'], self: false },
  { id: 'listening', label: 'Listening', skills: ['listening-meaning', 'listening-meaning-pt-PT'], self: false },
  { id: 'production', label: 'Active vocabulary', skills: ['production-native', 'production'], self: false },
  { id: 'spelling', label: 'Spelling', skills: ['listening', 'listening-pt-PT'], self: false },
  { id: 'context', label: 'Context', skills: ['context'], self: false },
  { id: 'pronunciation', label: 'Pronunciation', skills: ['pronunciation', 'pronunciation-pt-PT'], self: true },
  { id: 'sentences', label: 'Sentence practice', skills: ['sentence-production', 'sentence-listening', 'sentence-listening-pt-PT'], self: true },
] as const satisfies readonly { id: string; label: string; skills: readonly Skill[]; self: boolean }[];

export type LearningDimension = typeof learningDimensions[number]['id'];

function delayedChecks(reviews: StudySnapshot['reviews'], interval: number) {
  const prior = new Map<string, number>();
  let total = 0;
  let correct = 0;
  for (const review of [...reviews].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))) {
    const key = review.entryId + ':' + review.skill;
    const time = Date.parse(review.at);
    const previous = prior.get(key);
    if (previous !== undefined && time - previous >= interval * dayMs && review.assisted === false && !review.selfAssessed) {
      total++;
      if (review.result === 'correct') correct++;
    }
    prior.set(key, time);
  }
  return { interval, total, correct };
}


// Today and Library need the same skill thresholds without sorting the entire answer history.
export function vocabularyProgress(snapshot: StudySnapshot, now: Date, practiceAudio: boolean) {
  const { introductions, progress, config } = snapshot;
  const started = studiedIds(introductions, progress);
  const activeReviewIds = new Set<string>();
  const requiredBySense = new Map<string, Set<Skill>>();
  const eligible = new Map(learningDimensions.map(({ id }) => [id, new Set<string>()] as const));
  for (const pack of snapshot.packs) {
    for (const entry of pack.entries) {
      if (!started.has(entry.id) || !isStudyReady(entry, pack)) continue;
      const available = availableSkills(entry, pack.kind === 'practice' && practiceAudio,
        Boolean(pack.sourceContexts?.[entry.id]), pack.sourceAudioLocales?.[entry.id]);
      for (const skill of available) activeReviewIds.add(cardId(entry.id, skill));
      const required = requiredBySense.get(entry.id) ?? new Set<Skill>();
      for (const skill of available) if (!isSelfAssessment(skill) && skill !== 'production') required.add(skill);
      requiredBySense.set(entry.id, required);
      for (const dimension of learningDimensions) {
        const selected: readonly Skill[] = dimension.skills;
        if (available.some((skill) => selected.includes(skill))) eligible.get(dimension.id)!.add(entry.id);
      }
    }
  }
  const confirmedBySkill = new Map(skills.map((skill) => [skill, recalledSkills(progress, now, [skill], config.retention)]));
  const established = new Set([...requiredBySense].filter(([id, required]) =>
    required.size > 1 && [...required].every((skill) => confirmedBySkill.get(skill)?.has(id))).map(([id]) => id));
  return { startedIds: started, established, eligible, activeReviewIds };
}

export function summarizeProgress(snapshot: StudySnapshot, now: Date, practiceAudio: boolean) {
  const { introductions, progress, reviews, config } = snapshot;
  const { startedIds: started, established, eligible, activeReviewIds } = vocabularyProgress(snapshot, now, practiceAudio);
  const recall = recalledMeanings(progress, now, config.retention);
  const global = globalDailyPlan(snapshot.packs, undefined, introductions, progress, config, now, practiceAudio);

  const evidence = new Map(learningDimensions.map((dimension) => {
    const selected: readonly Skill[] = dimension.skills;
    const ids = dimension.self
      ? new Set(reviews.filter((review) => review.selfAssessed && selected.includes(review.skill)).map(({ entryId }) => entryId))
      : recalledSkills(progress, now, selected, config.retention);
    return [dimension.id, ids] as const;
  }));
  const dimensions = learningDimensions.map((dimension) => {
    const selected: readonly Skill[] = dimension.skills;
    const known = evidence.get(dimension.id)!;
    const available = eligible.get(dimension.id)!;
    const due = global.due.filter((item) => selected.includes(item.skill)).length;
    const confirmed = new Set([...known].filter((id) => available.has(id)));
    return { ...dimension, known: confirmed, eligible: available, due };
  });
  const transferSeen = new Set<string>();
  const transfer = { total: 0, correct: 0 };
  for (const review of [...reviews].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))) {
    if (review.skill !== 'context' || review.contextKind !== 'additional' || transferSeen.has(review.entryId)) continue;
    transferSeen.add(review.entryId);
    if (review.skill === 'context' && review.assisted === false && !review.selfAssessed) {
      transfer.total++;
      if (review.result === 'correct') transfer.correct++;
    }
  }
  const scheduledNext = progress.filter((state) => activeReviewIds.has(state.id) &&
    state.card.due > now && state.card.due.getTime() <= now.getTime() + 7 * dayMs).length;
  const opportunity = dimensions.filter((dimension) => !dimension.self && dimension.due > 0)
    .sort((a, b) => (b.eligible.size - b.known.size) - (a.eligible.size - a.known.size) || b.due - a.due)[0];
  const packs = snapshot.packs.map((pack) => {
    const plan = dailyPlan(pack, introductions, progress, config, now, practiceAudio);

    const words = { recalled: [], learning: [], ready: [], preparing: [] } as Record<
      'recalled' | 'learning' | 'ready' | 'preparing', typeof pack.entries
    >;
    for (const entry of pack.entries) {
      if (!isStudyReady(entry, pack)) words.preparing.push(entry);
      else if (recall.has(entry.id)) words.recalled.push(entry);
      else if (started.has(entry.id)) words.learning.push(entry);
      else words.ready.push(entry);
    }

    const locale = pack.locale;
    const listeningSkill = locale === 'pt-PT' ? 'listening-meaning-pt-PT' : 'listening-meaning';
    const hearing = recalledSkills(progress, now, [listeningSkill], config.retention);
    const production = recalledSkills(progress, now, locale === 'pt-PT' ? ['production-native', 'production'] : ['production-native'], config.retention);
    const comprehension = { total: pack.entries.length, reading: pack.entries.filter((entry) => recall.has(entry.id)).length,
      listening: pack.entries.filter((entry) => hearing.has(entry.id)).length,
      production: pack.entries.filter((entry) => production.has(entry.id)).length };
    return { pack, words, plan, comprehension, recalled: words.recalled.length, learning: words.learning.length,
      ready: words.ready.length, preparing: words.preparing.length, due: plan.due.length, next: plan.next.length };
  });

  // Use calendar dates in the account's timezone, including weeks with a DST change.
  const today = new Date(dayKey(now, config.timezone) + 'T00:00:00Z').getTime();
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today - (6 - index) * dayMs).toISOString().slice(0, 10);
    return { date, answers: 0 };
  });
  const byDay = new Map(days.map((day) => [day.date, day]));
  const bySkill = new Map<Skill, { answers: number; correct: number }>();
  for(const row of snapshot.history?.days??[]){
    const day=byDay.get(row.date);
    if(!day)continue;
    day.answers=row.count;
    for(const [skill,tally] of row.skills){
      const t=bySkill.get(skill)??{answers:0,correct:0};
      t.answers+=tally.total;t.correct+=tally.correct;bySkill.set(skill,t);
    }
  }
  for (const review of snapshot.history?[]:reviews) {
    const day = byDay.get(dayKey(new Date(review.at), config.timezone));
    if (!day) continue;
    day.answers++;
    if (review.selfAssessed || isSelfAssessment(review.skill)) continue;
    const skill = bySkill.get(review.skill) ?? { answers: 0, correct: 0 };
    skill.answers++;
    if (review.result === 'correct') skill.correct++;
    bySkill.set(review.skill, skill);
  }

  return {
    started: started.size,
    startedIds: started,
    recall,
    due: global.due.length,
    upcoming: scheduledNext,
    established, transfer, dimensions, opportunity, delayed: [7,30].map((interval,i)=>snapshot.history?
      snapshot.history.words.reduce((t,w)=>({interval,total:t.total+w.delayed[i].total,correct:t.correct+w.delayed[i].correct}),{interval,total:0,correct:0})
      :delayedChecks(reviews,interval)),
    packs,
    days,
    accuracy: skills.flatMap((skill) => {
      const result = bySkill.get(skill);
      return result ? [{ skill, ...result }] : [];
    }),
  };
}
