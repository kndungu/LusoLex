import { useMemo } from 'react';
import { pronunciationFor, alternatePronunciations, isGoogleRecording } from './pronunciations';
import type { StudySnapshot } from './db';
import { studyBuffer } from './study-buffer';
import type { Pack } from './pack';
import production from '../../media/audio-production.json' with {type:'json'};

export function AudioCoverage({snapshot,active,now}:{snapshot:StudySnapshot;active?:Pack;now:Date}) {
  const coverage = useMemo(()=>{
    const seen=new Map<string,{word:boolean;sentence:boolean;timed:boolean;alternate:boolean;googleWord:boolean;googleSentence:boolean}>();
    const totals = {'pt-BR':{entries:0,words:0,sentences:0,alternate:0,timed:0,googleWord:0,googleSentence:0},'pt-PT':{entries:0,words:0,sentences:0,alternate:0,timed:0,googleWord:0,googleSentence:0}};
    for (const pack of snapshot.packs) {
      if (pack.kind==='practice' || pack.kind==='draft') continue;
      for (const entry of pack.entries) {
        const locale=pack.sourceAudioLocales?.[entry.id] ?? entry.locale;
        const key=entry.id+':'+locale;
        const previous=seen.get(key);
        const flags=previous ?? {word:false,sentence:false,timed:false,alternate:false,googleWord:false,googleSentence:false};
        seen.set(key,flags);
        const row=totals[locale];
        if (!previous) row.entries++;
        if (entry.media.word_audio && !flags.word) {row.words++; flags.word=true;}
        if (!flags.googleWord && isGoogleRecording(pronunciationFor({sense:entry.id,locale,kind:'word',text:entry.lemma}))) {row.googleWord++; flags.googleWord=true;}
        if (entry.media.example_audio && entry.example) {
          if (!flags.sentence) {row.sentences++; flags.sentence=true;}
          const query={sense:entry.id,locale,kind:'example' as const,text:entry.example.sentence};
          if (!flags.googleSentence && isGoogleRecording(pronunciationFor(query))) {row.googleSentence++;flags.googleSentence=true;}
          if (pronunciationFor(query)?.timings?.length && !flags.timed) {row.timed++;flags.timed=true;}
          if (alternatePronunciations(query).length && !flags.alternate) {row.alternate++;flags.alternate=true;}
        }
      }
    }
    return totals;
  },[snapshot.packs]);
  const buffer=studyBuffer(snapshot,active,now);
  return <details className="panel section-panel progress-accuracy">
    <summary>Audio coverage</summary>
    {Object.entries(coverage).map(([locale,c])=><div key={locale} className="audio-coverage-region">
      <h4>{locale==='pt-BR'?'Brazilian Portuguese':'European Portuguese'}</h4>
      {([['Word recordings',c.words],['Google word recordings',c.googleWord],['Sentence recordings',c.sentences],['Google sentence recordings',c.googleSentence],['Timed sentences',c.timed],['Alternative sentence speakers',c.alternate]] as const).map(([label,count])=><div key={label}>
        <small>{label} · {count} of {c.entries}</small>
        <progress aria-label={label+' '+locale} value={count} max={Math.max(c.entries,1)}/>
      </div>)}
    </div>)}
    <p>Study-ready reserve · {buffer.ready} of {buffer.target} cards · {buffer.shortfall} still needed</p>
    <h4>Shared Google audio production</h4>
    {production.recordedItems > 0 && <div>
      <small>Google reference coverage · {production.googleCovered} of {production.recordedItems} recorded items</small>
      <progress aria-label="Google reference coverage" value={production.googleCovered} max={production.recordedItems}/>
    </div>}
    <p>{production.released} of {production.planned} planned recordings released · {production.remaining} pending</p>
    <p className="muted small">{production.failed ?? 0} rendering or validation attempts need repair</p>
    <p className="muted small">Local production meter · {production.monthlyCharacters.toLocaleString()} of {production.monthlyLimit.toLocaleString()} characters · {production.date}</p>
  </details>;
}
