import type { StudySnapshot } from './db';
import { dailyPlan, dayKey, globalDailyPlan, isStudyReady, recalledMeanings, skills, type Skill } from './study';

const dayMs = 86_400_000;

export function summarizeProgress(snapshot: StudySnapshot, now: Date, practiceAudio: boolean) {
  const { introductions, progress, reviews, config } = snapshot;
  const started = new Set(introductions.map(({ entryId }) => entryId));
  const recall = recalledMeanings(progress, now);
  const global = globalDailyPlan(snapshot.packs, undefined, introductions, progress, config, now, practiceAudio);
  const nextWeek = globalDailyPlan(snapshot.packs, undefined, introductions, progress, config, new Date(now.getTime() + 7 * dayMs), practiceAudio);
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

    return { pack, words, plan, recalled: words.recalled.length, learning: words.learning.length,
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
  for (const review of reviews) {
    const day = byDay.get(dayKey(new Date(review.at), config.timezone));
    if (!day) continue;
    day.answers++;
    const skill = bySkill.get(review.skill) ?? { answers: 0, correct: 0 };
    skill.answers++;
    if (review.result === 'correct') skill.correct++;
    bySkill.set(review.skill, skill);
  }

  const startedIds = new Set([...started, ...recall]);
  return {
    started: startedIds.size,
    startedIds,
    recall,
    due: global.due.length,
    upcoming: nextWeek.due.length - global.due.length,
    packs,
    days,
    accuracy: skills.flatMap((skill) => {
      const result = bySkill.get(skill);
      return result ? [{ skill, ...result }] : [];
    }),
  };
}
