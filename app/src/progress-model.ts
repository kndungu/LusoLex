import { activityHistory, defaultSentenceGoal } from './activity';
import type { StudySnapshot } from './db';
import type { Pack } from './pack';
import { dayKey } from './study';

export function dailyTotals({reviews, introductions, config,history:index}: Pick<StudySnapshot,'reviews'|'introductions'|'config'|'history'>, now: Date) {
  const history = activityHistory(reviews, config, now,index);
  const date = history.today;
  return { date, count: history.count(date), goal: history.goal(date), target: config.dailyNew,
    sentenceGoal: config.dailySentences ?? defaultSentenceGoal,
    sentences: Object.values(config.sentenceCompletions ?? {}).filter(at => dayKey(new Date(at), config.timezone) === date).length,
    learned: introductions.filter(item => dayKey(new Date(item.introducedAt), config.timezone) === date).length };
}

export function studiedIds(introductions: StudySnapshot['introductions'], progress: StudySnapshot['progress']) {
  const ids = new Set(introductions.map(({entryId}) => entryId));
  // Older imported review histories may lack a separate introduction. A seed alone is insufficient.
  for (const state of progress) if (state.card.reps > 0) ids.add(state.entryId);
  return ids;
}

export type Vocabulary = { startedIds: Set<string>; established: Set<string> };
export function breakdown(ids: Iterable<string>, vocabulary: Vocabulary) {
  const unique = new Set(ids);
  let studied = 0, established = 0;
  for (const id of unique) {
    if (!vocabulary.startedIds.has(id)) continue;
    studied++;
    if (vocabulary.established.has(id)) established++;
  }
  return { studied, established, learning: studied - established, unseen: unique.size - studied, total: unique.size };
}

export function occurrences(pack: Pack, started: Set<string>) {
  const groups = pack.kind === 'source'
    ? pack.entries.map(entry => ({ entry_ids: [entry.id], count: entry.frequency ?? 0 }))
    : pack.coverage;
  let total = 0, studied = 0;
  for (const group of groups) {
    if (!group.entry_ids.length) continue;
    total += group.count;
    if (group.entry_ids.every(id => started.has(id))) studied += group.count;
  }
  return { total, studied };
}

export function milestones(count: number) {
  const steps = [100, 250, 500, 1000, 2000, 5000, 10000];
  while (steps[steps.length - 1] <= count) steps.push(steps[steps.length - 1] + 5000);
  return steps;
}
export function nextStep(count: number) {
  return milestones(count).find(step => step > count)!;
}
export function packCrossing(before: number, after: number, total: number) {
  return [100, 75, 50, 25].find(step => before * 100 < step * total && after * 100 >= step * total);
}
