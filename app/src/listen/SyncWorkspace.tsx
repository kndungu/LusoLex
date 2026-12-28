import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Undo2, SkipForward, Play, Timer } from 'lucide-react';
import { trackSchema, type TimingDraft, type Track } from './model';
import './sync.css';

function stamp(ms: number) {
  const n = Math.round(Math.abs(ms) / 10);
  return (
    (ms < 0 ? '−' : '') +
    Math.floor(n / 6000) +
    ':' +
    String(Math.floor(n / 100) % 60).padStart(2, '0') +
    '.' +
    String(n % 100).padStart(2, '0')
  );
}

export function SyncWorkspace({
  title,
  track,
  value,
  preview,
  setPreview,
  now,
  duration,
  seek,
  save,
  close,
  busy,
  playing,
  ready,
  pending,
}: {
  title: string;
  track: Track;
  value: TimingDraft;
  preview: boolean;
  setPreview: (v: boolean) => void;
  now: () => number;
  duration: number;
  seek: (line: number) => void;
  save: (value: TimingDraft, selectionOnly?: boolean) => void;
  close: (publish: boolean) => void;
  busy: boolean;
  playing: boolean;
  ready: boolean;
  pending: boolean;
}) {
  const { cues, offsetMs, selected } = value;
  const [history, setHistory] = useState<TimingDraft[]>([]);
  const [error, setError] = useState('');
  const focus = useRef<HTMLButtonElement>(null);
  const marks = new Map(cues.map((c) => [c.line, c]));
  const mark = marks.get(selected);
  const lines = track.lines;
  useEffect(() => {
    const row = focus.current,
      list = row?.parentElement;
    if (row && list) list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
  }, [selected, preview]);
  function edit(next: TimingDraft) {
    if (!trackSchema.safeParse({ ...track, timingDraft: next }).success) {
      setError(
        'Marks must stay in order and cannot overlap. Move the playhead or adjust a neighbouring line.',
      );
      return;
    }
    setError('');
    setHistory((h) => [...h.slice(-49), value]);
    save(next);
  }
  function place(time: number, advance: boolean, line = selected) {
    const existing = marks.get(line);
    const startMs = Math.round(time - offsetMs);
    if (!Number.isFinite(startMs) || startMs < 0 || time < 0 || (duration && time >= duration)) {
      setError('Choose a position within the recording and after the timing offset.');
      return;
    }
    const other = cues.filter((c) => c.line !== line);
    if (other.some((c) => (c.line < line ? c.startMs >= startMs : c.startMs <= startMs))) {
      setError('Choose a time after the preceding line and before the next marked line.');
      return;
    }
    const cue = {
      ...existing,
      line,
      startMs,
      endMs: existing?.endMs === undefined ? undefined : existing.endMs + startMs - existing.startMs,
    };
    edit({
      ...value,
      cues: [...other, cue].sort((a, b) => a.startMs - b.startMs),
      selected: advance ? Math.min(line + 1, lines.length - 1) : line,
    });
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        preview ||
        !ready ||
        e.code !== 'Space' ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.target instanceof HTMLInputElement
      )
        return;
      e.preventDefault();
      if (!e.repeat) place(now(), true);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  function select(line: number) {
    setError('');
    save({ ...value, selected: line }, true);
  }
  return (
    <>
      <header className="sync-head">
        <button aria-label="Back to Listen" onClick={() => close(false)}>
          <ArrowLeft size={19} />
        </button>
        <div>
          <h2>Sync lyrics</h2>
          <small>{title}</small>
        </div>
        <div className="sync-tabs">
          {['Sync', 'Preview'].map((name, i) => (
            <button
              key={name}
              aria-pressed={preview === !!i}
              disabled={!!i && !marks.size}
              onClick={() => setPreview(!!i)}
            >
              {name}
            </button>
          ))}
        </div>
        <button className="apply-sync" disabled={!marks.size} onClick={() => close(true)}>
          <Check size={16} />
          Done
        </button>
      </header>
      {!preview && (
        <>
          <section className="sync-sheet">
            <div className="sync-count">
              <strong>
                {marks.size} / {lines.length} timed
              </strong>
              <small role="status">
                {busy
                  ? 'Saving…'
                  : pending
                    ? 'On this device'
                    : playing
                      ? 'Tap a line to time it'
                      : 'Play to time · Tap to select'}
              </small>
            </div>
            <progress aria-label="Timed lyrics" value={marks.size} max={lines.length} />
            <div className="sync-list">
              {lines.map((text, i) => {
                const cue = marks.get(i);
                return (
                  <button
                    key={i}
                    ref={i === selected ? focus : undefined}
                    aria-current={i === selected}
                    onClick={() => (playing && ready ? place(now(), true, i) : select(i))}
                  >
                    <small>{String(i + 1).padStart(2, '0')}</small>
                    <span lang="pt">{text}</span>
                    <time>{cue ? stamp(cue.startMs + offsetMs) : '–:––.––'}</time>
                  </button>
                );
              })}
            </div>
            <div className="sync-controls">
              <button disabled={!mark} onClick={() => seek(selected)}>
                <Play size={14} />
                Preview line
              </button>
              {[-250, 250].map((d) => (
                <button
                  key={d}
                  disabled={!mark}
                  onClick={() => mark && place(mark.startMs + offsetMs + d, false)}
                >
                  {d < 0 ? '−' : '+'}0.25s
                </button>
              ))}
              <button
                disabled={!mark}
                onClick={() => edit({ ...value, cues: cues.filter((c) => c.line !== selected) })}
              >
                Clear mark
              </button>
            </div>
            <div className="sync-controls">
              <span>All lines · {(offsetMs / 1000).toFixed(2)}s</span>
              {[-250, 250].map((d) => (
                <button
                  key={d}
                  aria-label={'All lines ' + (d < 0 ? '−' : '+') + '0.25s'}
                  disabled={Math.abs(offsetMs + d) > 60000}
                  onClick={() => edit({ ...value, offsetMs: offsetMs + d })}
                >
                  {d < 0 ? '−' : '+'}0.25s
                </button>
              ))}
            </div>
          </section>
          <div className="sync-dock">
            <div aria-live="polite">
              <small>
                LINE {selected + 1} OF {lines.length}
              </small>
              <strong lang="pt">{lines[selected]}</strong>
              {error ? (
                <span role="alert">{error}</span>
              ) : (
                <small>{lines[selected + 1] ? 'Next · ' + lines[selected + 1] : 'Last line'}</small>
              )}
            </div>
            <div className="sync-actions">
              <button
                disabled={!history.length}
                onClick={() => {
                  save(history.at(-1)!);
                  setHistory(history.slice(0, -1));
                  setError('');
                }}
              >
                <Undo2 size={17} />
                Undo
              </button>
              <button className="stamp" disabled={!ready} onClick={() => place(now(), true)}>
                <Timer size={20} />
                Line starts now <kbd>Space</kbd>
              </button>
              <button disabled={selected === lines.length - 1} onClick={() => select(selected + 1)}>
                Skip line
                <SkipForward size={16} />
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
