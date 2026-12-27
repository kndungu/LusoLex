import { createEmptyCard, Rating, type Card } from 'ts-fsrs';
import type { StudySnapshot } from './db';
import { digest } from './pack';
import { scheduler, isListeningSkill, type SentenceReview } from './study';

const identities = new Map<string, Promise<string>>();
export function sentenceIdentity(locale: string, words: string[]) {
  // A new recording of the same sentence keeps its history across packs.
  const key = locale + '|' + words.join(' ');
  let id = identities.get(key);
  if (!id) {
    id = digest(new TextEncoder().encode(key).buffer).catch(error => {
      identities.delete(key);
      throw error;
    });
    identities.set(key, id);
  }
  return id;
}

export function sentenceRating(misses: number, assisted: boolean): SentenceReview['rating'] {
  return misses ? Rating.Again : assisted ? Rating.Hard : Rating.Good;
}

export function sentenceCards(events: Record<string, SentenceReview> = {}) {
  const cards = new Map<string, Card>();
  const schedulers = new Map<number, ReturnType<typeof scheduler>>();
  const ordered = Object.entries(events).sort(([a,x],[b,y]) => x.at.localeCompare(y.at) || a.localeCompare(b));
  for (const [,event] of ordered) {
    const { sentenceId, retention, rating } = event;
    const at = new Date(event.at);
    const engine = schedulers.get(retention) ?? scheduler(retention);
    schedulers.set(retention, engine);
    const previous = cards.get(sentenceId) ?? createEmptyCard<Card>(at);
    cards.set(sentenceId, engine.next(previous, at, rating).card);
  }
  return cards;
}

type Candidate = { sentenceId: string; entry: {id: string} };
export function sentenceQueue<T extends Candidate>(candidates: T[], snapshot: Pick<StudySnapshot,'config'|'reviews'|'introductions'>, now: Date) {
  const cards = sentenceCards(snapshot.config.sentenceReviews);
  const recent = new Map(snapshot.introductions.map(item => [item.entryId, Date.parse(item.introducedAt)]));
  const latest = new Map<string, number>();
  const difficult = new Map<string, number>();
  for (const review of snapshot.reviews) {
    if (review.selfAssessed) continue;
    const key = review.entryId + ':' + review.skill;
    const time = Date.parse(review.at);
    if ((latest.get(key) ?? 0) >= time) continue;
    latest.set(key, time);
    const weight = isListeningSkill(review.skill) || review.skill === 'context' ? 2 : 1;
    difficult.set(key, review.result === 'correct' && !review.assisted ? 0 : weight);
  }
  const scores = new Map<string, number>();
  for (const [key,score] of difficult) {
    const id = key.split(':')[0];
    scores.set(id, Math.max(scores.get(id) ?? 0,score));
  }
  const seen = new Set<string>();
  const available: T[] = [];
  let nextDue: Date | undefined;
  for (const candidate of candidates) {
    if (seen.has(candidate.sentenceId)) continue;
    seen.add(candidate.sentenceId);
    const due = cards.get(candidate.sentenceId)?.due;
    if (due && due > now) {
      if (!nextDue || due < nextDue) nextDue = due;
    } else available.push(candidate);
  }
  const dueTime = (item: T) => cards.get(item.sentenceId)?.due.getTime() ?? Infinity;
  available.sort((a,b) => dueTime(a) - dueTime(b)
    || (scores.get(b.entry.id) ?? 0) - (scores.get(a.entry.id) ?? 0)
    || (recent.get(b.entry.id) ?? 0) - (recent.get(a.entry.id) ?? 0)
    || a.sentenceId.localeCompare(b.sentenceId));
  return { available, nextDue, cards };
}
