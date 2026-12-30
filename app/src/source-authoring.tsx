import {translateLines} from './listen/english';
import {saveCompanion} from './listen/cloud';
import {storeAudio} from './listen/local';
import { listenEnabled,lyricImport,trackSchema } from './listen/model';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpenText, FilePlus2 } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { guestLexicon, saveGuestSource } from './guest-source';
import { loadSharedLexicon, saveSourcePack } from './cloud';
import { isCuratedSource, automaticSourcePicks, buildSourceSelection, countSourcePicks, hashSource, importSource, pendingSourcePick, sourceCandidates,
  SOURCE_CARD_LIMIT, SOURCE_MAX_BYTES, sourceLabels, type Anchor, type KeyedSourceCandidate, type LexiconSense,
  type SourceDocument, type SourceMap, type SourcePick, type SourceType } from './source-pack';
import type { Locale, Pack } from './pack';
import { importSourceFile, isFileSource } from './source-files';
import { useStudyDatabase } from './study-database-context';

const number = new Intl.NumberFormat('en');

function locationLabel(location: SourceDocument['segments'][number]['location']) {
  if (location.type === 'line') return `Line ${location.number}`;
  if (location.type === 'chapter') return `Section ${location.number}`;
  if (location.type === 'page') return `Page ${location.number}`;
  if (location.type === 'region') return `Image text · ${Math.round(location.confidence)}% OCR confidence`;
  function timestamp(ms: number) {
    const seconds = Math.floor(ms / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }
  return `${timestamp(location.start)}–${timestamp(location.end)}`;
}

export function SourceCreator({ account, busy, perform, onClose, onSaved }: {
  account?: Session; busy: boolean; perform: (action: () => Promise<void>) => void;
  onClose: () => void; onSaved: (pack: Pack, listenSearch?: string,warning?:string) => Promise<void>;
}) {
  const database = useStudyDatabase();
  const [title, setTitle] = useState('');
  const [artist,setArtist]=useState('');
  const timing=useRef<ReturnType<typeof lyricImport>|undefined>(undefined);
  const [autoEnglish,setAutoEnglish]=useState(Boolean(account));
  const [translation,setTranslation]=useState<AbortController>();
  const [findRecording,setFindRecording]=useState(Boolean(account));
  useEffect(()=>()=>translation?.abort(),[translation]);
  const [locale, setLocale] = useState<Locale>('pt-BR');
  const [type, setType] = useState<SourceType>('song');
  const [input, setInput] = useState('');
  const [file, setFile] = useState<File>();
  const [start, setStart] = useState(1);
  const [end, setEnd] = useState<number>();
  const [activity, setActivity] = useState('');
  const [lexicon, setLexicon] = useState<LexiconSense[]>([]);
  const [corrected, setCorrected] = useState<Record<number, string>>({});
  const [correctionLimit, setCorrectionLimit] = useState(24);
  const [source, setSource] = useState<SourceDocument>();
  const [candidates, setCandidates] = useState<KeyedSourceCandidate[]>([]);
  const [picks, setPicks] = useState<Record<string, SourcePick>>({});
  const [omitted, setOmitted] = useState(0);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(24);
  const review = useRef<HTMLHeadingElement>(null);
  const collectionId = useRef<string>(undefined);

  useEffect(() => { if (source) review.current?.focus(); }, [source]);

  function suggest(document: SourceDocument, senses: LexiconSense[]) {
    const suggested = sourceCandidates(document, senses, locale);
    if (!suggested.length) throw new Error('The source has no Portuguese word candidates.');
    return suggested;
  }

  function reviewSource(document: SourceDocument, rows: KeyedSourceCandidate[], defaults = automaticSourcePicks(rows)) {
    setCandidates(rows);
    setSource(document);
    setPicks(defaults.picks);
    setOmitted(defaults.omitted);
    setCorrected({});
    setCorrectionLimit(24);
    setQuery('');
    setLimit(24);
  }

  async function savePack(document: SourceDocument, rows: KeyedSourceCandidate[], choices: Record<string, SourcePick>) {
    setActivity('Saving private pack…');
    const cards = await buildSourceSelection(document, rows, choices, locale);
    const defaultTitle = file?.name.replace(/\.[^.]+$/, '')
      || document.segments[0].text.replace(/\s+/g, ' ').trim().slice(0, 70);
    collectionId.current ??= 'source-' + await hashSource(crypto.randomUUID());
    const name=(title.trim() || defaultTitle || sourceLabels[type]).slice(0,200);
    const created=account
      ? await saveSourcePack(database,account,name,locale,document,cards,collectionId.current)
      : await saveGuestSource(database,name,locale,document,cards,collectionId.current);
    let warning:string|undefined;
    if(listenEnabled && (type==='song'||type==='audio')){
      const lines=document.segments.map(s=>s.text);
      let english:string[]|undefined;
      if(autoEnglish && lines.length>3000)warning='Pack saved. Listen supports up to 3,000 lines.';
      if(autoEnglish && lines.length<=3000){
        const controller=new AbortController();
        setTranslation(controller);
        try {english=await translateLines(lines,setActivity,controller.signal);}
        catch { if(!controller.signal.aborted)warning='Pack saved. English could not be prepared. Tap English in Listen to retry.'; }
        finally {setTranslation(undefined);}
      }
      setActivity('Finishing your listening setup…');
      try{
        const local=type==='audio'&&file&&file.type.startsWith('audio/')?await storeAudio(database,file):undefined;
        const timed=timing.current;
        const sourceTiming=timed && created.sourceHash && timed.lines.length===lines.length && timed.lines.every((line,i)=>line===lines[i])?{hash:created.sourceHash,cues:timed.cues,offsetMs:timed.offsetMs}:undefined;
        if(local||english||sourceTiming)await saveCompanion(account,database,{
          sourceTiming,collectionId:created.id,revision:0,active:local?.videoId??null,
          sourceEnglish:english&&created.sourceHash?{hash:created.sourceHash,lines:english}:undefined,
          tracks:local?[{...local,lines,english,offsetMs:0,cues:document.segments.flatMap(({location},line)=>location.type==='time'?[{line,startMs:location.start,endMs:location.end}]:[])}]:[]
        });
      } catch { warning='Pack saved. Open Listen to check the recording and retry sync.'; }
    }
    await onSaved(created, listenEnabled && type==='song' && findRecording && title.trim() ? [title.trim(),artist.trim()].filter(Boolean).join(' ').slice(0,200):undefined,warning);
  }

  function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const preview = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'preview';
    perform(async () => {
      try {
        timing.current=undefined;
        let document: SourceDocument;
        if (isFileSource(type)) {
          if (!file) throw new Error('Choose a file for the selected source type.');
          document = await importSourceFile(type, file, start, end, setActivity);
        } else {
          if (!input.trim()) throw new Error('Add some Portuguese text.');
          if(type==='song' && /\[\d{1,3}:\d{2}|^WEBVTT|\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->/m.test(input)){
            const parsed=lyricImport(input);
            if(!trackSchema.safeParse({videoId:'timed-input',...parsed}).success)throw new Error('Check the lyric timestamps for overlapping or invalid lines.');
            timing.current=parsed;
            document=importSource(type,parsed.lines.join('\n'));
          }else document = importSource(type, input);
        }
        setActivity('Matching vocabulary…');
        const senses = account ? await loadSharedLexicon(database, account) : await guestLexicon(locale);
        setLexicon(senses);
        const rows = suggest(document, senses);
        const defaults = automaticSourcePicks(rows);
        if (preview) reviewSource(document, rows, defaults);
        else await savePack(document, rows, defaults.picks);
      } finally { setActivity(''); }
    });
  }

  function applyCorrections() {
    if (!source) return;
    perform(async () => {
      const segments = source.segments.map((segment, index) => ({
        ...segment, text: (corrected[index] ?? segment.text).normalize('NFC'),
      }));
      if (segments.some(({text}) => !text.trim())
        || new TextEncoder().encode(segments.map(({text}) => text).join('\n')).byteLength > SOURCE_MAX_BYTES) {
        throw new Error('Keep each corrected passage nonempty and the full source within 100 KB.');
      }
      const document = { ...source, segments };
      reviewSource(document, suggest(document, lexicon));
    });
  }

  function save() {
    if (!source) return;
    perform(async () => {
      try { await savePack(source, candidates, picks); }
      finally { setActivity(''); }
    });
  }

  const hasCorrections = Object.keys(corrected).length > 0;
  const selected = countSourcePicks(candidates, picks);
  const filtered = candidates.filter(({ word }) => word.toLocaleLowerCase('pt').includes(query.trim().toLocaleLowerCase('pt')));
  return <section className="panel section-panel source-creator" aria-labelledby="create-pack-heading">
    <div className="section-heading">
      <h2 id="create-pack-heading"><FilePlus2 size={20} aria-hidden="true" /> Create a pack</h2>
      <button type="button" className="button subtle compact" onClick={onClose} disabled={busy}>Close</button>
    </div>
    {!account && <p className="muted small">Saved in this browser only. Words with complete cards in the public dictionary are ready to study. Other words stay in your pack for later.</p>}
    {activity && <p className="muted small" role="status">{activity}</p>}
    {translation&&<button type="button" className="button secondary" onClick={()=>translation.abort()}>Skip English for now</button>}
    {!source ? <form className="preferences-form source-form" onSubmit={analyze}>
      <label className="input-label">Pack title (optional)
        <input maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <div className="source-options">
        <label className="input-label">Source type
          <select value={type} onChange={(event) => {
            setType(event.target.value as SourceType); setFile(undefined); setStart(1); setEnd(undefined);
          }}>
            {Object.entries(sourceLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="input-label">Portuguese variety
          <select value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
            <option value="pt-BR">Brazilian Portuguese</option>
            <option value="pt-PT">European Portuguese</option>
          </select>
        </label>
      </div>
      {listenEnabled && (type==='song'||type==='audio')&&<><label><input type="checkbox" checked={autoEnglish} onChange={event=>setAutoEnglish(event.target.checked)}/> Prepare English translations on this device</label>
      {autoEnglish&&<p className="small muted">English stays hidden until you ask. The first use may download about 115 MB. {account?'Translations sync privately.':'Translations stay on this device.'}</p>}
      {type==='audio'&&<p className="small muted">Your recording stays on this device. Choose the same file on other devices to listen.</p>}</>}
      {account && listenEnabled && type==='song' && <><label className="input-label">Artist or club (optional)<input maxLength={100} value={artist} onChange={event=>setArtist(event.target.value)}/></label><label><input type="checkbox" checked={findRecording} onChange={event=>setFindRecording(event.target.checked)}/> Find on YouTube after importing</label>{findRecording&&<p className="muted small">Enter a song title to search YouTube. The song title and artist will be sent to YouTube.</p>}</>}
      {!isFileSource(type) && <label className="input-label">Portuguese source text
        <textarea required rows={7} maxLength={SOURCE_MAX_BYTES} value={input} onChange={(event) => setInput(event.target.value)}
          placeholder={type === 'subtitles' ? 'Paste SRT or WebVTT subtitles' : 'Paste the lyrics, poem, or passage'} />
      </label>}
      <label className="input-label">{isFileSource(type) ? 'Open a source file' : 'Or open a source file'}
        <input type="file" accept=".txt,.lrc,.srt,.vtt,.epub,.pdf,.png,.jpg,.jpeg,.webp,.mp3,.m4a,.mp4,.wav,.ogg,.opus,.webm" onChange={(event) => {
          const picked = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!picked) return;
          const name = picked.name;
          setFile(picked);
          setStart(1);
          setEnd(undefined);
          if (/\.pdf$/i.test(name)) setType('pdf');
          else if (/\.epub$/i.test(name)) setType('epub');
          else if (/\.(png|jpe?g|webp)$/i.test(name)) setType('image');
          else if (/\.(mp3|m4a|mp4|wav|ogg|opus|webm)$/i.test(name)) setType('audio');
          else perform(async () => {
            if (picked.size > SOURCE_MAX_BYTES) throw new Error('Choose a text file up to 100 KB.');
            setInput(await picked.text());
            if (/\.lrc$/i.test(name))setType('song');
            else if (/\.(srt|vtt)$/i.test(name)) setType('subtitles');
            else if (isFileSource(type)) setType('text');
          });
        }} />
      </label>
      {type === 'audio' && <p className="muted small">Use a recording up to 3 minutes. The first transcription downloads a speech model. Keep this page open while it runs.</p>}
      {file && isFileSource(type) && <p className="muted small">{file.name}</p>}
      {(type === 'epub' || type === 'pdf') && <div className="source-options">
        <label className="input-label">First {type === 'pdf' ? 'page' : 'section'}
          <input type="number" min={1} value={start || ''} onChange={(event) => setStart(Number(event.target.value))} required />
        </label>
        <label className="input-label">Last {type === 'pdf' ? 'page' : 'section'}
          <input type="number" min={start || 1} value={end ?? ''} placeholder="Up to 30"
            onChange={(event) => setEnd(event.target.value ? Number(event.target.value) : undefined)} />
        </label>
      </div>}

      <div className="source-import-actions">
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Working…' : 'Import automatically'}</button>
        <button type="submit" value="preview" className="button secondary" disabled={busy}>Preview import</button>
      </div>
    </form> : <>
      <div className="section-heading source-review-heading">
        <h3 ref={review} tabIndex={-1}>Review vocabulary</h3>
        <button type="button" className="button subtle compact" onClick={() => setSource(undefined)} disabled={busy}>Edit source</button>
      </div>
      <p className="muted small">Clear matches are selected automatically. Uncertain words are saved for later review and stay out of study.</p>
      {isFileSource(type) && <details className="source-corrections">
        <summary>Correct extracted text</summary>
        {source.segments.slice(0,correctionLimit).map((segment,index) => <label className="input-label" key={index}>
          {locationLabel(segment.location)} · passage {index + 1}
          <textarea rows={2} maxLength={4000} value={corrected[index] ?? segment.text}
            onChange={(event) => {
              const text = event.target.value;
              setCorrected((current) => ({...current, [index]: text}));
            }} />
        </label>)}
        {source.segments.length > correctionLimit && <button type="button" className="button subtle compact"
          onClick={() => setCorrectionLimit(correctionLimit + 24)}>Show more passages</button>}
        <button type="button" className="button secondary compact" disabled={!hasCorrections || busy}
          onClick={applyCorrections}>Rematch vocabulary</button>
      </details>}
      <details className="source-corrections">
        <summary>Edit vocabulary choices</summary>
        <label className="search-field source-search"><span className="sr-only">Filter vocabulary candidates</span>
          <input value={query} onChange={(event) => { setQuery(event.target.value); setLimit(24); }} placeholder="Find a word or expression" />
        </label>
        <div className="source-candidates">
          {filtered.slice(0, limit).map((candidate) => {
            const picked = picks[candidate.key];
            const first = source.segments[candidate.anchors[0].segment];
            return <div key={candidate.key} className="source-candidate">
              <div><strong lang={locale}>{candidate.word}</strong><small className="muted"> {number.format(candidate.anchors.length)} found · {locationLabel(first.location)}</small>
                <p lang={locale}>{first.text}</p></div>
              <label className="input-label"><span className="sr-only">Meaning for {candidate.word}</span>
                <select value={picked?.id ?? ''} disabled={busy} onChange={(event) => {
                  const id = event.target.value;
                  setPicks((old) => ({ ...old, [candidate.key]: { id } }));
                }}>
                  <option value="">Skip</option>
                  <option value={pendingSourcePick}>Keep for later review</option>
                  {candidate.senses.map(({ entry }) => <option value={entry.id} key={entry.id}>{entry.gloss} · {entry.pos}</option>)}
                  <option value="draft">Add a private draft meaning</option>
                </select>
              </label>
              {picked?.id === 'draft' && <label className="input-label">Draft meaning for {candidate.word}
                <input value={picked.meaning ?? ''} maxLength={150} disabled={busy} onChange={(event) => {
                  const meaning = event.target.value;
                  setPicks((old) => ({ ...old, [candidate.key]: { id: 'draft', meaning } }));
                }} />
              </label>}
            </div>;
          })}
        </div>
        {!filtered.length && <p className="muted">No matching words or expressions.</p>}
        {filtered.length > limit && <button type="button" className="button subtle compact"
          onClick={() => setLimit(limit + 24)}>Show more candidates</button>}
      </details>
      <div className="section-heading source-save">
        <p className="muted small" role="status">{number.format(selected)} selected{omitted > 0 && ` · ${number.format(omitted)} more in the source`}</p>
        <button type="button" className="button primary" disabled={busy || !selected || selected > SOURCE_CARD_LIMIT || hasCorrections} onClick={save}>
          {busy ? 'Saving…' : 'Save private pack'}
        </button>
      </div>
    </>}
  </section>;
}

export function SourceExplorer({ pack, recalled, refresh }: { pack: Pack; recalled?: ReadonlySet<string>; refresh?: { disabled: boolean; run: () => void } }) {
  const database = useStudyDatabase();
  const [map, setMap] = useState<SourceMap>();
  const [limit, setLimit] = useState(24);
  const [practice, setPractice] = useState(false);
  const [revealedLines, setRevealedLines] = useState<Set<number>>(new Set());
  const entries = new Map(pack.entries.map((entry) => [entry.id, entry]));
  useEffect(() => {
    let active = true;
    void database.sourceMaps.get(pack.key).then((value) => { if (active) setMap(value); }).catch(() => {});
    return () => { active = false; };
  }, [database, pack.key]);
  if (!map) return null;
  const curated = isCuratedSource(map.document);
  const lineRecall = recalled !== undefined && (map.document.type === 'song' || map.document.type === 'poem');
  const bySegment = new Map<number, Map<string, Anchor>>();
  for (const { sense, anchors } of map.cards) {
    for (const anchor of anchors) {
      if (!lineRecall && anchor.segment >= limit) continue;
      const group = bySegment.get(anchor.segment) ?? new Map<string, Anchor>();
      group.set(sense.id, anchor);
      bySegment.set(anchor.segment, group);
    }
  }
  const lines = lineRecall ? map.document.segments.map((_, index) => {
    const ids = [...(bySegment.get(index)?.keys() ?? [])];
    return { total: ids.length, recalled: ids.filter((id) => recalled.has(id)).length };
  }) : undefined;
  const complete = lines?.filter((line) => line.total > 0 && line.total === line.recalled).length ?? 0;

  return <section className={lineRecall ? 'source-line-progress' : undefined}>
    {lines && <div className="stat-line">
      <div><h4>Line recall</h4><b>{number.format(complete)} of {number.format(lines.length)} lines</b></div>
      <progress value={complete} max={lines.length} aria-label="Lines with all mapped meanings recalled" />
      <small>A line counts when you recall all its mapped study meanings.</small>
    </div>}
    <details className="panel section-panel source-explorer">
      <summary><BookOpenText size={18} aria-hidden="true" /> {lines ? 'Read lines and meanings' : curated && map.document.type === 'text' ? 'Explore study examples' : 'Explore source'}</summary>
      <div className="source-practice-controls">
        <button type="button" className="button secondary compact" aria-pressed={practice}
          onClick={() => { setPractice(!practice); setRevealedLines(new Set()); }}>{practice ? 'Show all meanings' : 'Practise the source'}</button>
        {practice && <p className="muted small">Read each passage, or play the original on your own player, then recall its meaning before revealing vocabulary.</p>}
      </div>
      {map.document.segments.slice(0, limit).map((segment, index) => {
        const line = lines?.[index];
        return <div className="source-segment" key={index}>
          <div className="source-segment-caption">
            <small className="muted">{locationLabel(segment.location)}</small>
            {line && <small className="muted">{line.total
              ? `${number.format(line.recalled)} of ${number.format(line.total)} meanings recalled`
              : 'No study meanings mapped'}</small>}
          </div>
          <p lang={pack.locale}>{segment.text}</p>
          {practice && !revealedLines.has(index) && <button className="button subtle compact" type="button"
            onClick={() => setRevealedLines((previous) => new Set([...previous, index]))}>Reveal meanings</button>}
          {(!practice || revealedLines.has(index)) && [...(bySegment.get(index)?.entries() ?? [])].map(([id, anchor]) => <small className="source-gloss" key={id}>
            {lines && <span className="sr-only">{recalled?.has(id) ? 'Recalled: ' : 'In study: '}</span>}
            <strong lang={pack.locale}>{segment.text.slice(anchor.start, anchor.end)}</strong> {entries.get(id)?.gloss}
          </small>)}
        </div>;
      })}
      {map.document.segments.length > limit && <button type="button" className="button subtle compact"
        onClick={() => setLimit(limit + 24)}>Show more source</button>}
    </details>
    {refresh && (curated ? <p className="muted small">Curated vocabulary · Study examples don’t add extra words to this pack.</p>
      : <button className="button secondary compact source-refresh" type="button" onClick={refresh.run} disabled={refresh.disabled}>Reprocess vocabulary</button>)}
  </section>;
}
