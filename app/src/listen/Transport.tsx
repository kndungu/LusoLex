import { useEffect, useState, type RefObject } from 'react';
import {
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Repeat1,
  RotateCcw,
  Languages,
  Headphones,
  AudioLines,
} from 'lucide-react';
import type { Player } from './youtube';
import type { Cue, Track } from './model';
const clock = (ms: number) =>
  Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');
export function Transport({
  syncing,
  player,
  playing,
  ready,
  current,
  track,
  position,
  duration,
  seek,
  jump,
  loop,
  toggleLoop,
  blind,
  toggleBlind,
  english,
  toggleEnglish,
  rate,
  rates,
  locked,
  held,
  loading,
}: {
  syncing?: boolean;
  player: RefObject<Player | undefined>;
  playing: boolean;
  ready: boolean;
  current?: Cue;
  track: Track;
  position: number;
  duration: number;
  seek: (line: number) => void;
  jump: (ms: number) => void;
  loop: boolean;
  toggleLoop: () => void;
  blind: boolean;
  toggleBlind: () => void;
  english: boolean;
  toggleEnglish: () => void;
  rate: number;
  rates: number[];
  locked: boolean;
  held: boolean;
  loading: boolean;
}) {
  const [time, setTime] = useState(position);
  useEffect(() => {
    setTime(position);
    if (!playing) return;
    const tick = () => setTime((player.current?.getCurrentTime() ?? 0) * 1000);
    tick();
    const id = setInterval(tick, 120);
    return () => clearInterval(id);
  }, [position, playing, player]);
  const next = track.cues.find((c) => c.startMs > (current?.startMs ?? time - track.offsetMs));
  const prev =
    [...track.cues].reverse().find((c) => c.startMs < (current?.startMs ?? time - track.offsetMs)) ?? current;
  const unavailable = !ready || locked;
  return (
    <footer className="transport">
      <input
        aria-label="Playback position"
        className="scrubber"
        type="range"
        min={0}
        max={duration || 1}
        step={1}
        value={Math.min(time, duration)}
        aria-valuetext={clock(time)}
        disabled={!ready || !duration}
        onChange={(e) => jump(e.currentTarget.valueAsNumber)}
        style={{
          background:
            'linear-gradient(to right,#a9f6d5 ' +
            (duration ? (100 * time) / duration : 0) +
            '%,#ffffff38 0) center / 100% 4px no-repeat',
        }}
      />
      <div className="timestamps">
        <span>{clock(time)}</span>
        <span>{clock(duration)}</span>
      </div>
      <div className="player-row">
        <button
          aria-label="Playback speed"
          disabled={!ready || rates.length < 2}
          onClick={() => {
            const options = rates.filter((r) => r >= 0.5 && r <= 1.5).sort((a, b) => b - a);
            if (options.length)
              player.current?.setPlaybackRate(options[(options.indexOf(rate) + 1) % options.length]);
          }}
        >
          {rate}×
        </button>
        {syncing ? (
          <button disabled={!ready} onClick={() => jump(Math.max(0, time - 3000))}>
            −3s
          </button>
        ) : (
          <button
            aria-label="Previous line"
            disabled={unavailable || !prev}
            onClick={() => prev && seek(prev.line)}
          >
            <SkipBack fill="currentColor" />
          </button>
        )}
        <button
          className="play-disc"
          aria-label={playing ? 'Pause' : 'Play'}
          disabled={!ready}
          onClick={() => {
            if (playing) player.current?.pauseVideo();
            else if (held && current) seek(current.line);
            else {
              if (time >= duration && duration) jump(0);
              player.current?.playVideo();
            }
          }}
        >
          {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </button>
        {syncing ? (
          <>
            <button disabled={!ready} onClick={() => jump(Math.min(duration, time + 3000))}>
              +3s
            </button>
            <button disabled={!ready} aria-label="Beginning" onClick={() => jump(0)}>
              <RotateCcw size={18} />
            </button>
          </>
        ) : (
          <>
            <button
              aria-label="Next line"
              disabled={unavailable || !next}
              onClick={() => next && seek(next.line)}
            >
              <SkipForward fill="currentColor" />
            </button>
            <button
              aria-label="Loop line"
              aria-pressed={loop}
              disabled={unavailable || (!current && !loop)}
              onClick={toggleLoop}
            >
              <Repeat1 />
            </button>
          </>
        )}
      </div>
      <div className="player-options">
        <button
          aria-label="Replay line"
          disabled={unavailable || !current}
          onClick={() => current && seek(current.line)}
        >
          <RotateCcw size={17} />
        </button>
        <button
          aria-pressed={english}
          disabled={!track.lines.length || locked || loading}
          onClick={toggleEnglish}
        >
          <Languages size={17} />
          English
        </button>
        <button aria-pressed={blind} disabled={!track.cues.length || locked} onClick={toggleBlind}>
          {blind ? (
            <>
              <AudioLines size={17} />
              Follow
            </>
          ) : (
            <>
              <Headphones size={17} />
              Listen first
            </>
          )}
        </button>
      </div>
    </footer>
  );
}
