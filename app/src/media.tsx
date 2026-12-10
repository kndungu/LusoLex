import { useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { useStudyDatabase } from './study-database-context';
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

export function AssetImage({ id, label }: { id: string; label: string }) {
  const { url, loading } = useAsset(id);
  const [bad, setBad] = useState(false);
  return url && !bad ? <img className="word-image" src={url} alt={label} onError={() => setBad(true)} />
    : loading ? null : <p className="muted small">Image unavailable.</p>;
}

export function AudioButton({ id, text, label, voice, onFailure, onPlayback }: {
  id?: string; text: string; label: string; voice?: SpeechSynthesisVoice; onFailure?: () => void; onPlayback?: () => void;
}) {
  const { url, loading } = useAsset(id);
  const [error, setError] = useState(false);
  const [slow, setSlow] = useState(false);
  const player = useRef<HTMLAudioElement>(null);
  const canPlay = Boolean(url || voice);
  useEffect(() => { if (!loading && !canPlay) onFailure?.(); }, [loading, canPlay, onFailure]);
  useEffect(() => () => { if (voice) window.speechSynthesis?.cancel(); }, [voice]);

  function play() {
    setError(false);
    const failed = () => { setError(true); onFailure?.(); };
    if (player.current && url) {
      player.current.currentTime = 0;
      player.current.playbackRate = slow ? 0.8 : 1;
      void player.current.play().then(onPlayback).catch(failed);
    } else if (voice) {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = slow ? 0.8 : 1;
      utterance.onstart = () => onPlayback?.();
      utterance.onerror = (event) => {
        if (event.error !== 'canceled' && event.error !== 'interrupted') failed();
      };
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    }
  }

  return <div className="audio-wrap">
    {url && <audio ref={player} src={url} preload="metadata" onError={() => { setError(true); onFailure?.(); }} />}
    <div className="audio-controls">
      <button className="button secondary compact" type="button" onClick={play} disabled={!canPlay}>
        <Volume2 size={17} /> {loading ? 'Loading audio' : canPlay ? label : 'Audio unavailable'}
      </button>
      {canPlay && <button className="button subtle compact speed" type="button" aria-pressed={slow}
        aria-label="Slow playback" onClick={() => setSlow(!slow)}>{slow ? '0.8×' : '1×'}</button>}
    </div>
    {!id && voice && <span className="muted small">Device voice preview</span>}
    {error && <span role="alert" className="muted small">Playback failed.</span>}
  </div>;
}
