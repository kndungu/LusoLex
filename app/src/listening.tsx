import { createContext, useMemo, type ReactNode } from 'react';
import { isListeningSkill, type Review, type Settings } from './study';
import type { StudySnapshot } from './db';

export function listeningHistory(reviews: Review[],index?:StudySnapshot["history"]) {
  const byWord = new Map<string, { streak:number; attempts:number }>();
  const dialects = { 'pt-BR': {total:0,correct:0}, 'pt-PT': {total:0,correct:0} };
  const read = new Set<string>();
  for(const word of index?.words??[]){
    if(word.read)read.add(word.entryId);
    const attempts=word.br.total+word.pt.total;
    if(attempts)byWord.set(word.entryId,{attempts,streak:word.streak});
    for(const locale of ['pt-BR','pt-PT'] as const){
      const t=locale==='pt-BR'?word.br:word.pt;
      dialects[locale].total+=t.total;dialects[locale].correct+=t.correct;
    }
  }
  for (const review of [...(index?[]:reviews)].sort((a,b)=>a.at.localeCompare(b.at))) {
    if (review.selfAssessed) continue;
    const good = review.result === 'correct' && !review.assisted;
    if (review.skill === 'meaning' && good) read.add(review.entryId);
    if (!isListeningSkill(review.skill)) continue;
    const locale = review.skill.endsWith('pt-PT') ? 'pt-PT' : 'pt-BR';
    dialects[locale].total++;
    if (good) dialects[locale].correct++;
    const prior = byWord.get(review.entryId);
    byWord.set(review.entryId, {streak:good ? (prior?.streak ?? 0)+1 : 0, attempts:(prior?.attempts ?? 0)+1});
  }
  const struggling = [...read].filter(id => byWord.get(id)?.streak === 0);
  return {byWord,dialects,struggling};
}

type Preferences = { history: ReturnType<typeof listeningHistory>; accent: Settings['accent']; voices: SpeechSynthesisVoice[] };
export const ListeningContext = createContext<Preferences>({history:listeningHistory([]),accent:'source',voices:[]});
export function ListeningProvider({snapshot,voices,children}:{snapshot?:StudySnapshot;voices:SpeechSynthesisVoice[];children:ReactNode}) {
  const history = useMemo(()=>listeningHistory(snapshot?.reviews ?? [],snapshot?.history),[snapshot?.reviews]);
  return <ListeningContext.Provider value={{history,accent:snapshot?.config.accent ?? 'source',voices}}>{children}</ListeningContext.Provider>;
}

export function ListeningStats({snapshot}:{snapshot:StudySnapshot}) {
  const {dialects,struggling} = useMemo(()=>listeningHistory(snapshot.reviews,snapshot.history),[snapshot.reviews]);
  const entries = new Map(snapshot.packs.flatMap(pack=>pack.entries.map(entry=>[entry.id,entry.lemma] as const)));
  const sentences = Object.values(snapshot.config.sentenceReviews ?? {});
  const measured = sentences.filter(s=>s.slowed!==undefined);
  const names = struggling.map(id=>entries.get(id)).filter(Boolean);
  return <details className="panel section-panel progress-accuracy">
    <summary>Listening · Lifetime</summary>
    <p className="muted small">Correct on the first try without help</p>
    {Object.entries(dialects).map(([locale,{total,correct}])=><p key={locale}>{locale==='pt-BR'?'Brazil':'Portugal'} · {total ? Math.round(correct*100/total)+'% ('+correct+' of '+total+')':'No attempts yet'}</p>)}
    <p>Sentence building · {sentences.length ? sentences.filter(s=>s.rating===3).length+' of '+sentences.length+' clean attempts':'No attempts yet'}</p>
    {measured.length>0 && <p>Slower playback · {measured.filter(s=>s.slowed).length} of {measured.length} tracked sentences</p>}
    {names.length>0 && <p>Recognised in writing, difficult by ear · {names.join(', ')}</p>}
  </details>;
}
