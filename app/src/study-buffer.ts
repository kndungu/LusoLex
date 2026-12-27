import { missingCardRequirements, type MissingRequirement } from './card-readiness';
import { dayKey } from './study';
import type { StudySnapshot } from './db';
import type { Locale, Pack } from './pack';

export type ProductionNeed = { id: string; locale: Locale; priority: 'review' | 'buffer'; needs: MissingRequirement[] };
export type ProductionPriority = { schemaVersion: 1; date: string; dailyNew: number; ready: number; focusReady: number; focusShortfall: number; target: number; shortfall: number; repairCount: number; candidates: ProductionNeed[]; audioUpgradeCandidates?: {id:string;locale:Locale;priority:"review"|"buffer"|"deep-dive"}[] };

export function studyBuffer(snapshot: StudySnapshot, focus: Pack | undefined, now: Date): ProductionPriority {
  const { config, introductions, progress, packs } = snapshot;
  const date = dayKey(now, config.timezone);
  const realPacks = packs.filter(pack => pack.kind !== 'practice');
  const started = new Set(introductions.map(introduction => introduction.entryId));
  const learnedToday = introductions.filter(introduction => dayKey(new Date(introduction.introducedAt), config.timezone) === date).length;
  const target = 2 * config.dailyNew + Math.max(0, config.dailyNew - learnedToday);
  const ready = new Set<string>();
  const readyDialects = new Set<string>();
  const focusReady = new Set<string>();
  const incomplete = new Map<string, ProductionNeed>();
  const dueBy = now.getTime() + 2 * 86400000;
  const due = new Set(progress.filter(state => state.card.due.getTime() <= dueBy).map(state => state.entryId));
  for (const pack of realPacks) for (const entry of pack.entries) {
    const locale = pack.sourceAudioLocales?.[entry.id] ?? pack.locale;
    const key = `${entry.id}:${locale}`;
    const needs = missingCardRequirements(entry, pack);
    if (!needs.length) {
      readyDialects.add(key);
      if (!started.has(entry.id)) { ready.add(entry.id); if (pack.id === focus?.id) focusReady.add(entry.id); }
    } else if (started.has(entry.id)) {
      incomplete.set(key, { id: entry.id, locale, priority: 'review', needs });
    }
  }
  for (const key of readyDialects) incomplete.delete(key);
  const repairs = [...incomplete.values()].sort((a,b) => Number(due.has(b.id)) - Number(due.has(a.id)) || a.id.localeCompare(b.id) || a.locale.localeCompare(b.locale));
  const candidates = new Map(repairs.map(candidate => [`${candidate.id}:${candidate.locale}`, candidate]));
  // Top up the active collection first, then the smallest enrolled collection when the library reserve is low.
  const queued = new Set<string>();
  const ranked = [...realPacks].sort((a,b) => Number(b.id === focus?.id) - Number(a.id === focus?.id) || a.entries.length - b.entries.length || a.id.localeCompare(b.id));
  for (const pack of ranked) {
    const remaining = pack.id === focus?.id ? Math.max(0, target - focusReady.size) : Math.max(0, target - ready.size - queued.size);
    if (!remaining) continue;
    let selected = 0;
    for (const entry of [...pack.entries].sort((a,b) => (b.frequency ?? 0) - (a.frequency ?? 0) || a.id.localeCompare(b.id))) {
      if (started.has(entry.id) || ready.has(entry.id) || queued.has(entry.id)) continue;
      const needs = missingCardRequirements(entry, pack);
      if (!needs.length || needs.includes('reviewed-meaning')) continue;
      const locale = pack.locale;
      const key = `${entry.id}:${locale}`;
      if (!candidates.has(key)) candidates.set(key, { id: entry.id, locale, priority: 'buffer', needs });
      queued.add(entry.id);
      if (++selected >= remaining || queued.size >= 45) break;
    }
  }
  const audio = new Map<string,{id:string;locale:Locale;priority:"review"|"buffer"|"deep-dive"}>();
  const marked = new Map<string,string>();
  for (const event of [...(snapshot.tuitionEvents ?? [])].sort((a,b)=>a.at.localeCompare(b.at))) {
    if (event.tuition==='start') marked.set(event.entryId,event.answer);
  }
  for (const pack of ranked) for (const entry of pack.entries) {
    if (!entry.example || !entry.media.example_audio) continue;
    const locale=pack.sourceAudioLocales?.[entry.id] ?? entry.locale;
    const key=entry.id+':'+locale;
    const priority = due.has(entry.id) && started.has(entry.id) ? 'review'
      : marked.get(entry.id)==='manual-v2' ? 'deep-dive'
      : !started.has(entry.id) && pack.id===focus?.id ? 'buffer' : undefined;
    if (priority && !audio.has(key)) audio.set(key,{id:entry.id,locale,priority});
  }
  const weights={'review':0,'buffer':1,'deep-dive':2};
  const audioUpgradeCandidates=[...audio.values()].sort((a,b)=>weights[a.priority]-weights[b.priority]).slice(0,100);
  return { schemaVersion: 1, date, dailyNew: config.dailyNew, ready: ready.size, focusReady: focusReady.size, focusShortfall: focus && focus.kind !== 'practice' ? Math.max(0, target-focusReady.size) : 0, target,
    shortfall: Math.max(0,target-ready.size), repairCount: repairs.length, audioUpgradeCandidates, candidates: [...candidates.values()].slice(0, 100) };
}
