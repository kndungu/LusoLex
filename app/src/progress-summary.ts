import type { StudySnapshot } from './db';
import { cardId, dailyPlan, dayKey, isStudyReady, recalledMeanings, skills, type Skill } from './study';

const dayMs = 86_400_000;

export function summarizeProgress(snapshot: StudySnapshot, now: Date, practiceAudio: boolean) {
  const { introductions, progress, reviews, config } = snapshot;
  const started = new Set(introductions.map(({ entryId }) => entryId));
  const recall = recalledMeanings(progress, now);
  const dueIds = new Set<string>();
  const packs = snapshot.packs.map((pack) => {
    const plan = dailyPlan(pack, introductions, progress, config, now, practiceAudio);
    for (const { entry, skill } of plan.due) dueIds.add(cardId(entry.id, skill));

    let recalled = 0;
    let learning = 0;
    let ready = 0;
    let preparing = 0;
    for (const entry of pack.entries) {
      if (!isStudyReady(entry, pack)) preparing++;
      else if (recall.has(entry.id)) recalled++;
      else if (started.has(entry.id)) learning++;
      else ready++;
    }

    return { pack, recalled, learning, ready, preparing, due: plan.due.length, next: plan.next.length };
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

  return {
    started: new Set([...started, ...recall]).size,
    recall,
    due: dueIds.size,
    packs,
    days,
    accuracy: skills.flatMap((skill) => {
      const result = bySkill.get(skill);
      return result ? [{ skill, ...result }] : [];
    }),
  };
}
