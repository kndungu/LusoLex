import { pronunciationFor, alternatePronunciations, speakerVariation, isGoogleRecording } from './pronunciations';
import { ListeningContext } from "./listening";
import { useContext, useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { useStudyDatabase } from './study-database-context';
import { sharedAudioBundle, sharedAudioDigest } from './shared-cards';
import { sharedVisualDigest } from './study';
import type { Locale } from './pack';

export function useVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    const speech = window.speechSynthesis;
    if (!speech) return;
    const refresh = () => setVoices(speech.getVoices().filter((voice) => voice.localService));
    refresh();
    speech.addEventListener('voiceschanged', refresh);
    return () => speech.removeEventListener('voiceschanged', refresh);
  }, []);
  return voices;
}

export function localeVoice(voices: SpeechSynthesisVoice[], locale: Locale) {
  return voices.find((voice) => voice.lang.replace('_', '-').toLowerCase() === locale.toLowerCase());
}

function useAsset(id: string | undefined) {
  const database = useStudyDatabase();
  const [data, setData] = useState<{ id?: string; url?: string; loading: boolean }>({ loading: Boolean(id) });
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    let url: string | undefined;
    void database.assets.get(id).then((asset) => {
      if (cancelled) return;
      if (asset) url = URL.createObjectURL(new Blob([asset.bytes], { type: asset.mime }));
      setData({ id, url, loading: false });
    }).catch(() => { if (!cancelled) setData({ id, loading: false }); });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, database]);
  return data.id === id ? data : { loading: Boolean(id) };
}

const audioBatches = new Map<string, Promise<Record<string, string>>>();
function loadSharedAudio(digest: string) {
  const bundle = sharedAudioBundle(digest);
  if (!bundle) return Promise.reject(new Error('Unknown recording'));
  let pending = audioBatches.get(bundle);
  if (!pending) {
    pending = fetch(import.meta.env.BASE_URL + bundle).then(response => {
      if (!response.ok) throw new Error('Audio download unavailable');
      return response.json() as Promise<Record<string, string>>;
    }).catch(error => { audioBatches.delete(bundle); throw error; });
    audioBatches.set(bundle, pending);
    if (audioBatches.size > 3) audioBatches.delete(audioBatches.keys().next().value!);
  }
  return pending.then(async batch => {
    if (!batch[digest]) throw new Error('Recording absent from batch');
    const bytes = Uint8Array.from(atob(batch[digest]), value => value.charCodeAt(0));
    const actual = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2,'0')).join('');
    if (actual !== digest) throw new Error('Recording checksum differs');
    return new Blob([bytes], { type: 'audio/mpeg' });
  }).catch(async () => {
    audioBatches.delete(bundle);
    const response=await fetch(import.meta.env.BASE_URL+'shared-media/'+digest+'.mp3');
    if(!response.ok)throw new Error('Audio download unavailable');
    const blob=await response.blob();
    const actual=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
    if(actual!==digest)throw new Error('Recording checksum differs');
    return blob;
  });
}

function useSharedAudio(digest: string | undefined) {
  const [data, setData] = useState<{ digest?: string; url?: string; loading: boolean }>({loading:Boolean(digest)});
  useEffect(() => {
    if (!digest) return;
    let cancelled = false;
    let url: string | undefined;
    void loadSharedAudio(digest).then(blob => {
      if (cancelled) return;
      url = URL.createObjectURL(blob);
      setData({digest,url,loading:false});
    }).catch(() => { if (!cancelled) setData({digest,loading:false}); });
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [digest]);
  return data.digest === digest ? data : {loading:Boolean(digest), url:undefined};
}

export function AssetImage({ id, label }: { id: string; label: string }) {
  const shared = sharedVisualDigest(id);
  const local = useAsset(shared ? undefined : id);
  const url = shared ? import.meta.env.BASE_URL + 'shared-media/' + shared + '.webp' : local.url;
  const loading = !shared && local.loading;
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [id]);
  return url && !bad ? <img className="word-image" src={url} alt={label} onError={() => setBad(true)} />
    : loading ? null : <p className="muted small">Image unavailable.</p>;
}

export function AudioButton({ onSlow, sense, locale, kind, repeatable, id, text, label, voice, onFailure, onPlayback, slowHint, autoPlay }: {
  onSlow?:()=>void; sense: string; locale: Locale; kind: 'word' | 'example'; repeatable?: boolean;
  autoPlay?: boolean; slowHint?: boolean; id?: string; text: string; label: string; voice?: SpeechSynthesisVoice; onFailure?: () => void; onPlayback?: () => void;
}) {
  const {history,accent,voices} = useContext(ListeningContext);
  const experience = history.byWord.get(sense);
  const original = sharedAudioDigest(id);
  const query = {sense,locale,kind,text};
  const primary = pronunciationFor(query);
  const recordings = alternatePronunciations(query);
  const google = isGoogleRecording(primary);
  const originalAlternative = Boolean(!google && id && primary?.role==='primary' && primary.sha256!==original);
  const alternativeIds = [...recordings.map(record=>record.sha256),...(originalAlternative ? ['original'] : [])];
  const [selected,setSelected] = useState<string|undefined>(() => {
    const attempts=experience?.attempts ?? 0;
    const variation=speakerVariation(experience?.streak ?? 0);
    const offset=Array.from(sense).reduce((n,c)=>n+c.charCodeAt(0),0);
    return alternativeIds.length && (attempts*3+offset)%5<variation ? alternativeIds[(attempts+offset)%alternativeIds.length] : undefined;
  });
  const [rejected,reject] = useState<string[]>([]);
  const variant = recordings.find(row=>row.sha256===selected && !rejected.includes(row.sha256));
  const match = selected==='original' && originalAlternative
    ? recordings.find(row=>row.sha256===original)
    : variant ?? (primary && !rejected.includes(primary.sha256) ? primary : undefined) ?? recordings.find(row=>!rejected.includes(row.sha256));
  const preferred = match && match.revision>0 && !rejected.includes(match.sha256) ? match.sha256 : undefined;
  const upgrade = preferred && preferred!==original ? preferred : undefined;
  const sharedAudio = upgrade ?? (original && !rejected.includes(original) ? original : undefined);
  const local = useAsset(original ? undefined : id);
  const shared = useSharedAudio(sharedAudio);
  const { url, loading } = sharedAudio && (shared.url || shared.loading || original) ? shared : local;
  const [loop, setLoop] = useState(false);
  const [position,setPosition] = useState(-1);
  const timings = repeatable && match && match.sha256 === sharedAudio ? match.timings : undefined;
  const [phraseStart,setPhraseStart] = useState<number>();
  const phraseEnd = useRef<number | undefined>(undefined);
  useEffect(() => { setPosition(-1); setPhraseStart(undefined); phraseEnd.current=undefined; }, [url]);
  useEffect(() => { setLoop(false); setError(false); }, [id, text]);
  useEffect(() => {
    if (preferred && sharedAudio===preferred && !shared.loading && !shared.url) reject(old=>old.includes(preferred)?old:[...old,preferred]);
  }, [preferred, sharedAudio, shared.loading, shared.url]);
  const [error, setError] = useState(false);
  const [rate,setRate] = useState(slowHint || experience?.streak===0 ? 0.8 : 1);
  const [duration,setDuration] = useState(0);
  useEffect(()=>{setDuration(0);setRange(undefined);},[url]);
  const [range,setRange] = useState<{start:number;end:number}>();
  const animation = useRef(0);
  const [take,setTake] = useState(0);
  const alternatives = voices.filter(v => {
    const tag = v.lang.replace('_','-').toLowerCase();
    return accent==='both' ? ['pt-br','pt-pt'].includes(tag) : tag===(accent==='source' ? locale : accent)?.toLowerCase();
  });
  const alternate = alternatives[((experience?.streak ?? 0)+take)%alternatives.length];
  const streak = experience?.streak ?? 0;
  const variation = streak >= 6 ? 3 : streak >= 3 ? 2 : streak >= 1 ? 1 : 0;
  const replays = useRef(0);
  function hearAlternate(speaker:SpeechSynthesisVoice) {
    player.current?.pause();
    setLoop(false);
    const utterance=new SpeechSynthesisUtterance(text);
    utterance.voice=speaker;
    utterance.lang=speaker.lang;
    utterance.rate=rate;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    setTake(n=>n+1);
  }
  useEffect(() => { if (slowHint) setRate(0.8); }, [slowHint]);
  useEffect(() => () => {
    cancelAnimationFrame(animation.current);
    if (repeatable) window.speechSynthesis?.cancel();
  }, [url,repeatable]);
  const player = useRef<HTMLAudioElement>(null);
  const startTimer = useRef<number | undefined>(undefined);
  const canPlay = Boolean(url || (voice && !loading));
  useEffect(() => { if (!loading && !canPlay && !preferred) onFailure?.(); }, [loading, canPlay, onFailure, preferred]);
  useEffect(() => () => { if (voice) window.speechSynthesis?.cancel(); }, [voice]);
  useEffect(() => () => {
    window.clearTimeout(startTimer.current);
    startTimer.current = undefined;
  }, [url]);

  function clearStartTimer() {
    window.clearTimeout(startTimer.current);
    startTimer.current = undefined;
  }

  function failed() {
    clearStartTimer();
    if (preferred && sharedAudio===preferred && shared.url) { reject(old=>old.includes(preferred)?old:[...old,preferred]); return; }
    setError(true);
    onFailure?.();
  }

  function play(automatic = false, range?: {start:number;end:number}) {
    setError(false);
    const audioSession = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (audioSession) audioSession.type = 'playback';
    const audio = player.current;
    if (audio && url) {
      clearStartTimer();
      // Reload the clip on the tap so WebKit can restart playback after a Home Screen relaunch.
      audio.defaultPlaybackRate = rate;
      document.querySelectorAll('audio').forEach(other=>{if (other!==audio) other.pause();});
      window.speechSynthesis?.cancel();
      if (audio.getAttribute('src') !== url) audio.src = url;
      audio.preservesPitch = true;
      audio.currentTime = range?.start ?? 0;
      setRange(range);
      phraseEnd.current=range?.end;
      if (range) setLoop(false);
      audio.playbackRate = audio.defaultPlaybackRate;
      const attempt = window.setTimeout(() => {
        audio.pause();
        failed();
      }, 8000);
      startTimer.current = attempt;
      void audio.play().catch(error => {
        if (startTimer.current !== attempt) return;
        if (automatic && error.name === 'NotAllowedError') clearStartTimer();
        else failed();
      });
    } else if (voice) {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = rate;
      utterance.onstart = () => onPlayback?.();
      utterance.onerror = (event) => {
        if (event.error !== 'canceled' && event.error !== 'interrupted') failed();
      };
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    }
  }

  useEffect(() => {
    if (!autoPlay || !url) return;
    const timer = window.setTimeout(() => {
      if (!document.hidden && player.current?.paused && startTimer.current === undefined) play(true);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [autoPlay, url]);

  function track(audio: HTMLAudioElement) {
    cancelAnimationFrame(animation.current);
    if (audio.paused) return;
    if (phraseEnd.current !== undefined && audio.currentTime >= phraseEnd.current) {
      if (audio.dataset.repeat === 'true') audio.currentTime = Number(audio.dataset.start);
      else { audio.pause(); return; }
    }
    if (repeatable) setPosition(audio.currentTime);
    animation.current = requestAnimationFrame(()=>track(audio));
  }

  return <div className="audio-wrap">
    {url && <audio key={url} ref={player} loop={Boolean(repeatable && loop && !range)}
      data-repeat={loop} data-start={range?.start ?? 0} preload="none" onError={failed}
      onLoadedMetadata={event=>setDuration(event.currentTarget.duration)}
      onPlaying={event=>{ if (event.currentTarget.playbackRate<1) onSlow?.(); track(event.currentTarget); }}
      onPause={() => { cancelAnimationFrame(animation.current); setPosition(-1); }}
      onEnded={event=>{
        if (loop && range) { event.currentTarget.currentTime=range.start; void event.currentTarget.play().catch(failed); }
        else setPosition(-1);
      }}
      onTimeUpdate={({ currentTarget }) => {
        if (startTimer.current === undefined || currentTarget.currentTime <= 0) return;
        clearStartTimer();
        onPlayback?.();
      }} />}
    <div className="audio-controls">
      <button className="button secondary compact" type="button" onClick={() => {
          setPhraseStart(undefined);
          // Keep the first full replay as a reference, then vary familiar sentences.
          if (!google && repeatable && !alternativeIds.length && alternate && !loop && (replays.current++ * 3 + 4) % 5 < variation) hearAlternate(alternate);
          else play();
        }} disabled={!canPlay}>
        <Volume2 size={17} /> {loading ? 'Loading audio' : canPlay ? label : 'Audio unavailable'}
      </button>
      {canPlay && <button className="button subtle compact speed" type="button" aria-pressed={rate!==1}
        aria-label="Slow playback" onClick={() => {
          const next = rate===1 ? 0.8 : rate===0.8 ? 0.65 : 1;
          setRate(next);
          if (player.current) {
            player.current.playbackRate=next;
            if (next<1 && !player.current.paused) onSlow?.();
          }
        }}>{rate}×</button>}
      {url && repeatable && <button className="button subtle compact" type="button" aria-pressed={loop}
        onClick={() => {
          if (loop) { clearStartTimer(); player.current?.pause(); }
          else if (player.current?.paused) play(false,range);
          setLoop(!loop);
        }}>{loop ? 'Stop loop' : 'Loop'}</button>}
    </div>
    {repeatable && url && duration>0 && <input className="speech-timeline" type="range" min={0} step={0.01} max={duration}
      aria-label="Sentence position" value={Math.max(0,position)} onChange={event=>{
        const audio=player.current;
        if (!audio) return;
        phraseEnd.current=undefined;
        setRange(undefined);
        setPhraseStart(undefined);
        audio.currentTime=event.currentTarget.valueAsNumber;
        setPosition(audio.currentTime);
        if (audio.paused) void audio.play().catch(failed);
      }}/>}
    {repeatable && alternativeIds.length>0 && <button className="button subtle compact" type="button" onClick={()=>{
      player.current?.pause();
      setLoop(false);
      const choices = [undefined,...alternativeIds.filter(id=>!rejected.includes(id))];
      setSelected(choices[(choices.indexOf(selected)+1)%choices.length]);
    }}>Change speaker · {selected==='original' ? 'Original voice' : variant?.speaker.replace(/^pt-(BR|PT)-/,'') ?? 'Reference'}</button>}
    {repeatable && !google && alternate && <button className="button subtle compact" type="button" onClick={()=>hearAlternate(alternate)}>Hear another speaker · {alternate.lang}</button>}
    {timings && timings.length > 0 && url && <div className="timed-words" aria-label="Tap a word to hear it in the sentence">
      {timings.map((word,index) => <button key={index} type="button" className={position >= word.start && position < word.end ? 'spoken' : ''}
        aria-pressed={phraseStart===index || Boolean(range && word.start>=range.start && word.end<=range.end)} onClick={() => {
          if (phraseStart===undefined) { play(false,word); setPhraseStart(index); }
          else { const first=timings[Math.min(phraseStart,index)], last=timings[Math.max(phraseStart,index)]; setPhraseStart(undefined); play(false,{start:first.start,end:last.end}); }
        }}>{word.word}</button>)}
      <small>Tap a word, then another to replay a phrase.</small>
    </div>}
    {!id && !google && voice && <span className="muted small">Device voice preview</span>}
    {error && <span role="alert" className="muted small">Audio couldn’t play. Tap to try again.</span>}
  </div>;
}
