import { useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { useStudyDatabase } from './study-database-context';
import { sharedAudioDigest } from './shared-cards';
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

export function AudioButton({ id, text, label, voice, onFailure, onPlayback }: {
  id?: string; text: string; label: string; voice?: SpeechSynthesisVoice; onFailure?: () => void; onPlayback?: () => void;
}) {
  const sharedAudio = sharedAudioDigest(id);
  const local = useAsset(sharedAudio ? undefined : id);
  const url = sharedAudio ? import.meta.env.BASE_URL + 'shared-media/' + sharedAudio + '.mp3' : local.url;
  const loading = !sharedAudio && local.loading;
  const [error, setError] = useState(false);
  const [slow, setSlow] = useState(false);
  const player = useRef<HTMLAudioElement>(null);
  const startTimer = useRef<number | undefined>(undefined);
  const canPlay = Boolean(url || voice);
  useEffect(() => { if (!loading && !canPlay) onFailure?.(); }, [loading, canPlay, onFailure]);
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
    setError(true);
    onFailure?.();
  }

  function play() {
    setError(false);
    const audioSession = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (audioSession) audioSession.type = 'playback';
    const audio = player.current;
    if (audio && url) {
      clearStartTimer();
      // Reload the clip on the tap so WebKit can restart playback after a Home Screen relaunch.
      audio.defaultPlaybackRate = slow ? 0.8 : 1;
      audio.src = url;
      audio.playbackRate = audio.defaultPlaybackRate;
      const attempt = window.setTimeout(() => {
        audio.pause();
        failed();
      }, 8000);
      startTimer.current = attempt;
      void audio.play().catch(() => { if (startTimer.current === attempt) failed(); });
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
    {url && <audio key={url} ref={player} preload="none" onError={failed}
      onTimeUpdate={({ currentTarget }) => {
        if (startTimer.current === undefined || currentTarget.currentTime <= 0) return;
        clearStartTimer();
        onPlayback?.();
      }} />}
    <div className="audio-controls">
      <button className="button secondary compact" type="button" onClick={play} disabled={!canPlay}>
        <Volume2 size={17} /> {loading ? 'Loading audio' : canPlay ? label : 'Audio unavailable'}
      </button>
      {canPlay && <button className="button subtle compact speed" type="button" aria-pressed={slow}
        aria-label="Slow playback" onClick={() => setSlow(!slow)}>{slow ? '0.8×' : '1×'}</button>}
    </div>
    {!id && voice && <span className="muted small">Device voice preview</span>}
    {error && <span role="alert" className="muted small">Audio couldn’t play. Tap to try again.</span>}
  </div>;
}
