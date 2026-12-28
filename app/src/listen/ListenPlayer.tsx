import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Clock, Search, Video, AudioLines, Play } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import type { Pack } from '../pack';
import { PackCrest } from '../pack-cover';
import { AudioButton } from '../media';
import { recalledMeanings } from '../study';
import { useStudyDatabase } from '../study-database-context';
import { isCuratedSource, type SourceMap } from '../source-pack';
import {
  activeCue,
  editLyrics,
  termIndex,
  lineMatches,
  lyricsFromSource,
  parseVideoId,
  trackSchema,
  type Candidate,
  type Companion,
  type Track,
} from './model';
import { discoverRecording, readCompanion, saveCompanion } from './cloud';
import { loadYoutube, type Player } from './youtube';
import { recommendedRecording, recordingQuery } from './catalog';
import { Transport } from './Transport';
import { translateLines } from './english';
import { storeAudio } from './local';
import { sample, vocabulary, audioPlayer, sampleStarts } from './demo';
import rain from './rain.mp3';
import './listen.css';

function errorMessage(error: unknown) {
  if (error instanceof Error && error.name === 'ZodError' && 'issues' in error) {
    const first = (error.issues as { path: unknown[]; message: string }[])[0];
    if (first?.path[0] === 'cues')
      return (
        'Check the timing at mark ' +
        (Number(first.path[1]) + 1) +
        '. Each line must start after the previous one without overlap.'
      );
    return 'Check the length and format of the lyrics and timing marks.';
  }
  return error instanceof Error ? error.message : 'Listening setup could not be saved.';
}

export function ListenPlayer({
  account,
  pack,
  onBack,
  initialQuery,
}: {
  account: Session;
  pack: Pack;
  onBack: () => void;
  initialQuery?: string;
}) {
  const database = useStudyDatabase();
  const [companion, setCompanion] = useState<Companion>();
  const [map, setMap] = useState<SourceMap>();
  const [query, setQuery] = useState(initialQuery ?? recordingQuery(pack));
  const [link, setLink] = useState('');
  const [region, setRegion] = useState('PT');
  const [results, setResults] = useState<Candidate[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const editingTrack = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [reload, setReload] = useState(0);
  const running = useRef(false);
  const searched = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    let generation = 0;
    async function refresh() {
      if (running.current || editingTrack.current) return;
      const attempt = ++generation;
      const cached = await database.listenCompanions.get(pack.id);
      if (controller.signal.aborted || attempt !== generation || running.current) return;
      if (cached && !editingTrack.current) {
        setCompanion(cached);
        setPending(!!cached.pending);
      }
      try {
        const remote =
          cached?.pending && navigator.onLine
            ? await saveCompanion(account, database, cached)
            : await readCompanion(account, database, pack.id, controller.signal);
        if (
          !controller.signal.aborted &&
          attempt === generation &&
          !running.current &&
          !editingTrack.current
        ) {
          setLoaded(true);
          setCompanion(remote);
          setError('');
          setPending('pending' in remote && !!remote.pending);
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setError(errorMessage(e));
          if (!cached) setCompanion({ collectionId: pack.id, revision: 0, active: null, tracks: [] });
        }
      }
    }
    void database.sourceMaps.get(pack.key).then((value) => {
      if (!controller.signal.aborted) setMap(value);
    });
    void refresh();
    function foreground() {
      if (!document.hidden && !running.current) void refresh();
    }
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', foreground);
    return () => {
      alive.current = false;
      controller.abort();
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [database, account.user.id, pack.key, reload]);
  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      if (alive.current) setError(errorMessage(e));
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function persist(value: Companion) {
    if (value.tracks.length > 20) throw new Error('This pack already has 20 recordings. Restore one below.');
    const draft = { ...value, mutationId: crypto.randomUUID() };
    let result: Companion;
    try {
      result = await saveCompanion(account, database, draft);
    } catch (error) {
      if (alive.current) {
        setCompanion(draft);
        setPending(true);
      }
      throw error;
    }
    if (alive.current) {
      setCompanion(result);
      setPending(!navigator.onLine || ('pending' in result && !!result.pending));
    }
  }
  useEffect(() => {
    const known = recommendedRecording(pack);
    if (
      !loaded ||
      !map ||
      !companion ||
      companion.active ||
      companion.tracks.length ||
      searched.current ||
      !navigator.onLine
    )
      return;
    if (!known && !initialQuery) return;
    searched.current = true;
    void run(async () => {
      if (known) {
        const [candidate] = await discoverRecording(account, '', 'PT', undefined, known.videoId);
        if (!alive.current) return;
        if (candidate?.eligible && candidate.videoId === known.videoId) {
          await persist({
            ...companion,
            active: known.videoId,
            tracks: [sourceTrack(known.videoId)],
          });
          return;
        }
      }
      setResults(await discoverRecording(account, initialQuery ?? recordingQuery(pack), 'PT'));
    });
  }, [companion, initialQuery, map, loaded]);
  const track = companion?.tracks.find((track) => track.videoId === companion.active);
  function sourceTrack(videoId: string): Track {
    const original = lyricsFromSource(map);
    const prepared = companion?.sourceEnglish;
    const timing = companion?.sourceTiming;
    const useTiming =
      timing && timing.hash === pack.sourceHash && !companion?.tracks.length && original.lines.length > 0;
    return {
      videoId,
      ...original,
      cues: useTiming ? timing.cues : [],
      offsetMs: useTiming ? timing.offsetMs : 0,
      english:
        prepared && prepared.hash === pack.sourceHash && prepared.lines.length === original.lines.length
          ? prepared.lines
          : undefined,
    };
  }
  function attach(videoId: string) {
    if (!companion) return;
    void run(async () => {
      const existing = companion.tracks.find((track) => track.videoId === videoId);
      const next = existing ?? sourceTrack(videoId);
      await persist({
        ...companion,
        active: videoId,
        tracks: existing ? companion.tracks : [...companion.tracks, next],
      });
      setEditing(false);
      setResults(undefined);
    });
  }
  function saveTrack(next: Track) {
    if (!companion) return;
    void run(() =>
      persist({
        ...companion,
        tracks: companion.tracks.map((item) =>
          item.videoId === next.videoId ? trackSchema.parse(next) : item,
        ),
      }),
    );
  }
  return (
    <section
      className={
        'listen-room' +
        (track && !editing ? ' now-playing' + (track.localHash ? ' audio-only' : ' cinema') : '')
      }
    >
      <div className="listen-heading">
        <button className="button subtle compact" onClick={onBack}>
          <ArrowLeft size={17} /> Library
        </button>
        <span>
          <AudioLines size={15} /> Listen
        </span>
      </div>
      <h1>
        {pack.cover && <PackCrest pack={pack} size={48} />}
        {pack.title}
      </h1>
      {!companion && <p role="status">Loading your recording…</p>}
      {error && (
        <div className="message error" role="alert">
          {error}{' '}
          <button className="button subtle compact" onClick={() => setReload((value) => value + 1)}>
            Retry sync
          </button>
          {pending && (
            <button
              className="button subtle compact"
              onClick={() =>
                void run(async () => {
                  if (!window.confirm('Discard local listening edits and load the saved cloud version?'))
                    return;
                  await database.listenCompanions.delete(pack.id);
                  setPending(false);
                  setReload((value) => value + 1);
                })
              }
            >
              Load cloud version
            </button>
          )}
        </div>
      )}
      {pending && <p className="small muted">Changes saved on this device. They will sync when connected.</p>}
      {companion && (!track || editing) && (
        <section className="panel section-panel listen-setup">
          <h2>{track ? 'Change recording' : 'Find a recording'}</h2>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setResults(undefined);
              void run(async () => setResults(await discoverRecording(account, query, region)));
            }}
          >
            <label className="input-label">
              Song title, artist or club
              <input
                required
                maxLength={200}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <label className="input-label">
              Country code
              <input
                required
                pattern="[A-Z]{2}"
                maxLength={2}
                value={region}
                onChange={(event) => setRegion(event.target.value.toUpperCase())}
              />
            </label>
            <p className="muted small">Only this search query and country are sent to YouTube.</p>
            <button className="button primary" disabled={busy}>
              <Search size={16} /> Find on YouTube
            </button>
          </form>
          {busy && !results && <p role="status">Checking recordings…</p>}
          {results?.length === 0 && (
            <p role="status">No matches found. Try the artist’s name or paste a video link.</p>
          )}
          {!!results?.length && (
            <div className="listen-results" aria-label="YouTube search results">
              {results.map((result) => (
                <div key={result.videoId} className="listen-result">
                  <div>
                    <strong>{result.title}</strong>
                    <p className="small muted">{result.channel} · YouTube</p>
                    {!result.eligible && <p className="small">Playback may be restricted.</p>}
                  </div>
                  <a
                    href={'https://www.youtube.com/watch?v=' + result.videoId}
                    target="_blank"
                    rel="noopener"
                  >
                    Preview
                  </a>
                  <button
                    className="button secondary compact"
                    disabled={busy || !result.eligible}
                    onClick={() => attach(result.videoId)}
                  >
                    Use recording
                  </button>
                </div>
              ))}
            </div>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              try {
                attach(parseVideoId(link));
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
          >
            <label className="input-label">
              Or paste a YouTube video link
              <input
                value={link}
                required
                onChange={(event) => setLink(event.target.value)}
                placeholder="https://www.youtube.com/watch?v=…"
              />
            </label>
            <button className="button secondary" disabled={busy}>
              Attach recording
            </button>
          </form>
          <label className="input-label">
            Or use audio from this device
            <input
              type="file"
              accept="audio/*"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                void run(async () => {
                  const local = await storeAudio(database, file);
                  const existing = companion.tracks.find((item) => item.localHash === local.localHash);
                  await persist({
                    ...companion,
                    active: local.videoId,
                    tracks: existing
                      ? companion.tracks
                      : [...companion.tracks, { ...sourceTrack(local.videoId), ...local }],
                  });
                  setEditing(false);
                });
              }}
            />
          </label>
          <p className="small muted">
            Lyrics and timing sync privately. The audio file stays on this device.
          </p>
          {companion.tracks.length > 0 && (
            <div className="listen-results">
              <h3>Previously attached</h3>
              {companion.tracks.map((item) => (
                <button
                  key={item.videoId}
                  className="button secondary compact"
                  disabled={busy}
                  onClick={() => attach(item.videoId)}
                >
                  Restore {item.localHash ? 'local audio · ' + item.localHash.slice(0, 6) : item.videoId}
                </button>
              ))}
            </div>
          )}
          {track && (
            <button className="button subtle" onClick={() => setEditing(false)}>
              Cancel
            </button>
          )}
        </section>
      )}
      {track && !editing && (
        <>
          <details className="recording-menu">
            <summary>Recording options</summary>
            <div className="listen-tools">
              <button
                className="button subtle compact"
                disabled={busy}
                onClick={() => {
                  if (!editingTrack.current || window.confirm('Discard unsaved edits and change recording?'))
                    setEditing(true);
                }}
              >
                Change recording
              </button>
              <button
                className="button subtle compact"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      'Detach this recording? Saved lyrics and timing will still be available under Previously attached.',
                    )
                  )
                    void run(() => persist({ ...companion!, active: null }));
                }}
              >
                Remove recording
              </button>
            </div>
          </details>
          <TrackView
            key={track.videoId}
            track={track}
            map={map}
            pack={pack}
            busy={busy}
            editingTrack={editingTrack}
            saveTrack={saveTrack}
          />
        </>
      )}
      {map && isCuratedSource(map.document) && !track?.lines.length && (
        <p className="muted small">
          This pack has original teaching examples. Add the actual lyrics to follow the recording.
        </p>
      )}
    </section>
  );
}

export function ListenDemo() {
  return (
    <section className="listen-room now-playing audio-only demo-scene">
      <div className="listen-heading">
        <a href="#library" className="button subtle compact">
          <ArrowLeft size={17} /> Library
        </a>
        <span>
          <AudioLines size={15} /> Now playing
        </span>
      </div>
      <h1>Depois da chuva</h1>
      <TrackView track={sample} busy={false} saveTrack={() => {}} />
    </section>
  );
}

function TrackView({
  track,
  map,
  pack,
  busy,
  saveTrack,
  editingTrack,
}: {
  editingTrack?: { current: boolean };
  track: Track;
  map?: SourceMap;
  pack?: Pack;
  busy: boolean;
  saveTrack: (track: Track) => void;
}) {
  const database = useStudyDatabase();
  const audio = useRef<HTMLAudioElement>(null);
  const demo = !pack;
  const [fileUrl, setFileUrl] = useState('');
  const [localMissing, setLocalMissing] = useState(false);
  const [english, setEnglish] = useState(false);
  const [translating, setTranslating] = useState('');
  const translation = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => translation.current?.abort(), []);
  async function toggleEnglish() {
    if (track.english) {
      setEnglish(!english);
      return;
    }
    if (busy || translation.current) return;
    const controller = new AbortController();
    translation.current = controller;
    setEditorError('');
    try {
      const lines = await translateLines(track.lines, setTranslating, controller.signal);
      if (!controller.signal.aborted) {
        saveTrack({ ...track, english: lines });
        setEnglish(true);
      }
    } catch (error) {
      if (!controller.signal.aborted) setEditorError(errorMessage(error));
    } finally {
      translation.current = undefined;
      setTranslating('');
    }
  }
  useEffect(() => {
    if (!track.localHash) return;
    let live = true,
      url = '';
    void database.listenAudio
      .get(track.localHash)
      .then((record) => {
        if (!live) return;
        if (!record) {
          setLocalMissing(true);
          return;
        }
        url = URL.createObjectURL(record.file);
        setFileUrl(url);
      })
      .catch(() => setLocalMissing(true));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [track.localHash, database]);
  const [editorError, setEditorError] = useState('');
  const [reset, setReset] = useState(false);
  const [offset, setOffset] = useState(track.offsetMs);
  const [undo, setUndo] = useState<{ cues: Track['cues']; line: number }[]>([]);
  const mount = useRef<HTMLDivElement>(null);
  const player = useRef<Player | undefined>(undefined);
  const currentLine = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [rates, setRates] = useState<number[]>([]);
  const [rate, setRate] = useState(1);
  const [problem, setProblem] = useState('');
  const [retry, setRetry] = useState(0);
  const [loop, setLoop] = useState(false);
  const [blind, setBlind] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [follow, setFollow] = useState(true);
  const [textEdit, setTextEdit] = useState(false);
  const [lyrics, setLyrics] = useState(track.lines.join('\n'));
  const [timing, setTiming] = useState(false);
  useEffect(() => {
    if (editingTrack) editingTrack.current = timing || textEdit || !!translating;
    return () => {
      if (editingTrack) editingTrack.current = false;
    };
  }, [editingTrack, timing, textEdit, translating]);
  const [draft, setDraft] = useState(track.cues);
  const [selected, setSelected] = useState(0);
  const [word, setWord] = useState<{ id: string; term: string; gloss: string; line: number }>();
  const [wordStatus, setWordStatus] = useState('');
  const wordEntry = pack?.entries.find((entry) => entry.id === word?.id);
  useEffect(() => {
    let live = true;
    if (word && !demo)
      void Promise.all([
        database.introductions.get(word.id),
        database.progress.where('entryId').equals(word.id).toArray(),
      ]).then(([introduced, states]) => {
        if (live)
          setWordStatus(
            recalledMeanings(states, new Date()).has(word.id)
              ? 'Recalled'
              : introduced
                ? 'In study'
                : 'New word',
          );
      });
    return () => {
      live = false;
    };
  }, [word?.id, database]);
  const timeline = useMemo(
    () => (timing ? { ...track, cues: draft, offsetMs: offset } : track),
    [timing, track, draft, offset],
  );
  const cue = activeCue(timeline, position, duration);
  const timedLines = useMemo(() => new Set(timeline.cues.map((c) => c.line)), [timeline.cues]);
  const [held, setHeld] = useState<number>();
  const current = held === undefined ? cue : track.cues.find((c) => c.line === held);
  const cueRef = useRef(cue);
  const lastCue = useRef<number | undefined>(undefined);
  const loopSeek = useRef(-Infinity);
  const modes = useRef({ loop, blind, track });
  modes.current = { loop, blind, track };
  useEffect(() => {
    let disposed = false;
    setReady(false);
    setProblem('');
    if (track.localHash && !fileUrl) return;
    if (audio.current) {
      const local = audioPlayer(audio.current, () => setProblem('Press Play to start the sample.'));
      player.current = local;
      setReady(true);
      setDuration(demo ? 9000 : local.getDuration() * 1000);
      setRates(local.getAvailablePlaybackRates());
      return () => {
        local.destroy();
        player.current = undefined;
      };
    }
    if (!navigator.onLine) {
      setProblem('Connect to the internet to play this YouTube recording.');
      const reconnect = () => setRetry((n) => n + 1);
      window.addEventListener('online', reconnect);
      return () => window.removeEventListener('online', reconnect);
    }
    const holder = document.createElement('div');
    mount.current?.replaceChildren(holder);
    const messages: Record<number, string> = {
      2: 'Invalid video.',
      5: 'Video playback failed.',
      100: 'This video is no longer available.',
      101: 'The owner has disabled embedding.',
      150: 'The owner has disabled embedding.',
      153: 'YouTube could not identify this app.',
    };
    void loadYoutube()
      .then((YT) => {
        if (disposed) return;
        player.current = new YT.Player(holder, {
          videoId: track.videoId,
          width: '100%',
          height: '100%',
          playerVars: { playsinline: 1, controls: 1, origin: location.origin },
          events: {
            onReady: ({ target }) => {
              if (disposed) return;
              player.current = target;
              setReady(true);
              setDuration(target.getDuration() * 1000);
              setRates(target.getAvailablePlaybackRates());
            },
            onStateChange: ({ target, data }) => {
              if (disposed) return;
              if (data === 1) {
                setHeld(undefined);
                setProblem('');
              }
              if (data === 0 && cueRef.current) {
                const last = cueRef.current;
                if (modes.current.loop) {
                  target.seekTo(Math.max(0, last.startMs + modes.current.track.offsetMs) / 1000, true);
                  target.playVideo();
                  return;
                }
                if (modes.current.blind) setHeld(last.line);
              }
              setPlaying(data === 1);
              setPosition(target.getCurrentTime() * 1000);
              setDuration(target.getDuration() * 1000);
              setRates(target.getAvailablePlaybackRates());
            },
            onPlaybackRateChange: ({ data }) => {
              if (!disposed) setRate(data);
            },
            onAutoplayBlocked: () => {
              if (!disposed) setProblem('Tap Play in the video to start.');
            },
            onError: ({ data }) => {
              if (!disposed) {
                setProblem(messages[data] ?? 'This recording cannot be played here.');
                setPlaying(false);
              }
            },
          },
        });
      })
      .catch((e) => {
        if (!disposed) setProblem(errorMessage(e));
      });
    function visibility() {
      if (document.hidden) player.current?.pauseVideo();
    }
    document.addEventListener('visibilitychange', visibility);
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) player.current?.pauseVideo();
      },
      { threshold: 0.01 },
    );
    if (mount.current) observer.observe(mount.current);
    const online = () => setRetry((n) => n + 1);
    window.addEventListener('online', online);
    return () => {
      disposed = true;
      observer.disconnect();
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visibility);
      player.current?.destroy();
      player.current = undefined;
    };
  }, [track.videoId, retry, fileUrl]);
  // Keep the clock outside React. A long transcript only repaints at a boundary.
  useEffect(() => {
    if (!ready || !playing) return;
    const timer = window.setInterval(() => {
      const p = player.current;
      if (!p || document.hidden) return;
      const time = p.getCurrentTime() * 1000,
        total = p.getDuration() * 1000;
      const next = activeCue(timeline, time, total);
      paintWords(time);
      const previous = cueRef.current;
      if (previous && next?.line !== previous.line && (loop || blind) && !timing) {
        const index = timeline.cues.indexOf(previous);
        const boundary =
          (previous.endMs ?? timeline.cues[index + 1]?.startMs ?? total - timeline.offsetMs) +
          timeline.offsetMs;
        if (index >= 0 && time >= boundary && time - boundary < 650) {
          if (blind && !loop) {
            p.pauseVideo();
            setHeld(previous.line);
            setRevealed(false);
            setPosition(previous.startMs + timeline.offsetMs);
            return;
          }
          if (performance.now() - loopSeek.current > 500) {
            loopSeek.current = performance.now();
            p.seekTo(Math.max(0, previous.startMs + timeline.offsetMs) / 1000, true);
            return;
          }
        }
      }
      cueRef.current = next;
      if (next?.line !== previous?.line) setPosition(time);
    }, 100);
    return () => clearInterval(timer);
  }, [ready, playing, timeline, loop, blind, timing]);
  useEffect(() => {
    if (held === undefined) cueRef.current = cue;
    if (current?.line !== lastCue.current) {
      lastCue.current = current?.line;
      setRevealed(false);
      if (follow) scrollToLine();
    }
  }, [cue, current, follow, held]);
  function paintWords(time: number) {
    const node = currentLine.current;
    if (!node) return;

    const elapsed = time - (cueRef.current?.startMs ?? 0) - timeline.offsetMs;
    node
      .querySelectorAll('[data-start]')
      .forEach((word) => word.classList.toggle('spoken', Number(word.getAttribute('data-start')) <= elapsed));
  }
  useEffect(() => {
    paintWords(position);
  }, [position, current?.line, blind, revealed]);
  function jump(ms: number) {
    setHeld(undefined);
    setWord(undefined);
    setFollow(true);
    setRevealed(false);
    cueRef.current = activeCue(timeline, ms, duration);
    player.current?.seekTo(ms / 1000, true);
    setPosition(ms);
  }
  function scrollToLine() {
    const node = currentLine.current,
      box = node?.parentElement;
    if (node && box)
      box.scrollTop +=
        node.getBoundingClientRect().top -
        box.getBoundingClientRect().top -
        (box.clientHeight - node.offsetHeight) / 2;
  }
  useEffect(() => {
    if (!timing) {
      setDraft(track.cues);
      setOffset(track.offsetMs);
    }
    if (!textEdit) setLyrics(track.lines.join('\n'));
  }, [track, timing, textEdit]);
  function seek(line: number) {
    const mark = timeline.cues.find((item) => item.line === line);
    if (!mark || !ready) return;
    const time = Math.max(0, Math.min(duration || Infinity, mark.startMs + timeline.offsetMs));
    setHeld(undefined);
    setWord(undefined);
    setFollow(true);
    cueRef.current = mark;
    player.current?.seekTo(time / 1000, true);
    setPosition(time);
    setRevealed(false);
    player.current?.playVideo();
  }
  function changeMarks(cues: Track['cues']) {
    setUndo((history) => [...history.slice(-49), { cues: draft, line: selected }]);
    setDraft([...cues].sort((a, b) => a.startMs - b.startMs));
    setEditorError('');
  }
  function mark() {
    const timestamp = Math.round((player.current?.getCurrentTime() ?? 0) * 1000 - offset);
    if (timestamp < 0 || selected >= track.lines.length) {
      setEditorError('Wait until the recording reaches the selected offset.');
      return;
    }
    if (draft.some((c) => c.line !== selected && c.startMs === timestamp)) {
      setEditorError('Another line already starts here. Play or seek to a new position.');
      return;
    }
    const next = [...draft.filter((c) => c.line !== selected), { line: selected, startMs: timestamp }].sort(
      (a, b) => a.startMs - b.startMs,
    );
    changeMarks(next);
    setSelected(Math.min(track.lines.length - 1, selected + 1));
  }
  const entries = pack?.entries ?? vocabulary;
  const indexByTerm = useMemo(() => termIndex(entries), [entries]);
  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry] as const)), [entries]);
  const wordTimes = useMemo(
    () => new Map(track.cues.map((c) => [c.line, demo ? sampleStarts[c.line] : c.wordStarts])),
    [track.cues, demo],
  );
  const rendered = useMemo(
    () =>
      track.lines.map((line, index) => {
        function fragment(start: number, end: number) {
          const starts = wordTimes.get(index);
          if (!starts) return line.slice(start, end);
          let number = line.slice(0, start).match(/\S+/g)?.length ?? 0;
          return line
            .slice(start, end)
            .split(/(\s+)/)
            .map((token, k) =>
              token.trim() ? (
                <span key={k} data-start={starts[number++]}>
                  {token}
                </span>
              ) : (
                token
              ),
            );
        }
        const exact = map && map.document.segments[index]?.text === line && !isCuratedSource(map.document);
        const anchors = exact
          ? map.cards.flatMap((card) =>
              card.anchors.filter((a) => a.segment === index).map((a) => ({ ...a, id: card.sense.id })),
            )
          : lineMatches(line, indexByTerm);
        let cursor = 0;
        const nodes = [];
        for (const anchor of anchors.sort((a, b) => a.start - b.start || b.end - a.end)) {
          if (anchor.start < cursor || anchor.end > line.length) continue;
          const entry = byId.get(anchor.id);
          if (!entry) continue;
          nodes.push(fragment(cursor, anchor.start));
          const stop = anchor.end + (line.slice(anchor.end).match(/^[.,!?;:…]+/)?.[0].length ?? 0);
          nodes.push(
            <button
              key={anchor.start}
              aria-label={line.slice(anchor.start, anchor.end)}
              className="lyric-word"
              onClick={() => {
                player.current?.pauseVideo();
                setWord({
                  line: index,
                  id: entry.id,
                  term: line.slice(anchor.start, anchor.end),
                  gloss: entry.gloss,
                });
                setWordStatus('');
              }}
            >
              {fragment(anchor.start, stop)}
            </button>,
          );
          cursor = stop;
        }
        nodes.push(fragment(cursor, line.length));
        return nodes;
      }),
    [track.lines, map, byId, indexByTerm, wordTimes],
  );
  return (
    <div className="listen-layout">
      <div className="listen-video-column">
        {demo || track.localHash ? (
          <div className="listen-sample">
            {localMissing && (
              <p>
                Choose the same audio file under Recording options → Change recording to listen on this
                device.
              </p>
            )}
            <audio
              hidden
              preload="auto"
              ref={audio}
              src={demo ? rain : fileUrl || undefined}
              onLoadedMetadata={(event) => setDuration(event.currentTarget.duration * 1000)}
              onError={() => setProblem('This audio could not be played. Try an MP3 or WAV file.')}
              aria-label={pack?.title ?? 'Depois da chuva'}
              onPlay={() => {
                setHeld(undefined);
                setPlaying(true);
                setPosition((audio.current?.currentTime ?? 0) * 1000);
              }}
              onPause={() => setPlaying(false)}
              onSeeked={(e) => {
                setHeld(undefined);
                setPosition(e.currentTarget.currentTime * 1000);
              }}
              onRateChange={(e) => setRate(e.currentTarget.playbackRate)}
              onEnded={() => {
                setPlaying(false);
                if (loop && current) seek(current.line);
                else if (blind && current) setHeld(current.line);
                else setPosition(duration);
              }}
            />
          </div>
        ) : (
          <>
            <div className="listen-video" ref={mount} />
            <a
              className="button subtle compact"
              target="_blank"
              rel="noopener"
              href={'https://www.youtube.com/watch?v=' + track.videoId}
            >
              <Video size={18} /> Open on YouTube
            </a>
          </>
        )}
        {problem && (
          <div className="message" role="alert">
            {problem}
            <button className="button subtle compact" onClick={() => setRetry((n) => n + 1)}>
              Retry player
            </button>
          </div>
        )}
      </div>
      <section className="listen-lyrics">
        {translating && (
          <div role="status">
            {translating}{' '}
            <button className="button secondary compact" onClick={() => translation.current?.abort()}>
              Cancel
            </button>
          </div>
        )}
        {!demo && (
          <div className="listen-tools">
            <button
              className="button subtle compact"
              disabled={timing || busy || !!translating}
              onClick={() => {
                player.current?.pauseVideo();
                setTextEdit(!textEdit);
                setReset(false);
                setEditorError('');
                setBlind(false);
                setHeld(undefined);
              }}
            >
              {' '}
              {textEdit ? 'Cancel' : track.lines.length ? 'Edit lyrics' : 'Add lyrics'}
            </button>
            {track.lines.length > 0 && (
              <button
                disabled={!ready || textEdit || busy || !!translating}
                className="button subtle compact"
                onClick={() => {
                  setTiming(!timing);
                  setUndo([]);
                  setEditorError('');
                  setBlind(false);
                  setHeld(undefined);
                  setLoop(false);
                  const missing = track.lines.findIndex((_, i) => !track.cues.some((c) => c.line === i));
                  setSelected(Math.max(0, missing));
                  setDraft(track.cues);
                }}
              >
                <Clock size={16} /> {timing ? 'Cancel' : track.cues.length ? 'Fix timing' : 'Sync lines'}
              </button>
            )}
          </div>
        )}
        {editorError && (
          <p className="message error" role="alert">
            {editorError}
          </p>
        )}
        {textEdit && (
          <form
            className="listen-editor"
            onSubmit={(event) => {
              event.preventDefault();
              try {
                const next = editLyrics(track, lyrics, reset);
                if (!next.english) setEnglish(false);
                saveTrack(next);
                setTextEdit(false);
              } catch (e) {
                setEditorError(errorMessage(e));
              }
            }}
          >
            <label className="input-label">
              Your lyrics or timed LRC, SRT or WebVTT
              <textarea rows={8} value={lyrics} onChange={(event) => setLyrics(event.target.value)} />
            </label>
            <input
              aria-label="Import lyrics file"
              type="file"
              accept=".txt,.lrc,.srt,.vtt"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                if (file.size > 100000) {
                  setEditorError('Choose a file under 100 KB.');
                  return;
                }
                void file
                  .text()
                  .then((text) => {
                    setLyrics(text);
                    setEditorError('');
                  })
                  .catch(() => setEditorError('Unable to read this file.'));
              }}
            />
            {!!track.cues.length && (
              <label>
                <input type="checkbox" checked={reset} onChange={(e) => setReset(e.target.checked)} /> Reset
                timing for plain text
              </label>
            )}
            <p className="muted small">
              Enhanced LRC supports word highlighting. For new lyrics, tap English after saving to translate
              on this device.
            </p>
            <button className="button primary" disabled={busy}>
              Save lyrics
            </button>
          </form>
        )}
        {timing && (
          <div
            className="listen-editor"
            onKeyDown={(event) => {
              if (event.code === 'Space' && event.target === event.currentTarget) {
                event.preventDefault();
                mark();
              }
            }}
            tabIndex={0}
          >
            <label className="input-label">
              Line to synchronize
              <select value={selected} onChange={(e) => setSelected(Number(e.target.value))}>
                {track.lines.map((line, index) => (
                  <option key={index} value={index}>
                    {index + 1}. {line}
                  </option>
                ))}
              </select>
            </label>
            <p>{track.lines[selected]}</p>
            <p className="muted small">
              {draft.length} / {track.lines.length} timed
            </p>
            <div className="listen-tools">
              <button className="button primary compact" onClick={mark}>
                Line starts now
              </button>
              <button
                className="button secondary compact"
                onClick={() => changeMarks(draft.filter((c) => c.line !== selected))}
              >
                Clear mark
              </button>
              <button
                className="button secondary compact"
                onClick={() => setSelected(Math.max(0, selected - 1))}
              >
                Previous
              </button>
            </div>
            <div className="listen-tools">
              <button
                className="button secondary compact"
                onClick={() =>
                  changeMarks(
                    draft.map((c) =>
                      c.line === selected ? { ...c, startMs: Math.max(0, c.startMs - 250) } : c,
                    ),
                  )
                }
              >
                −0.25s
              </button>
              <button
                className="button secondary compact"
                onClick={() =>
                  changeMarks(
                    draft.map((c) => (c.line === selected ? { ...c, startMs: c.startMs + 250 } : c)),
                  )
                }
              >
                +0.25s
              </button>
              <button
                className="button primary compact"
                disabled={busy}
                onClick={() => {
                  try {
                    saveTrack(
                      trackSchema.parse({
                        ...track,
                        offsetMs: offset,
                        cues: [...draft].sort((a, b) => a.startMs - b.startMs),
                      }),
                    );
                    setTiming(false);
                    setEditorError('');
                  } catch (e) {
                    setEditorError(errorMessage(e));
                  }
                }}
              >
                Save timing
              </button>
            </div>
            <div className="listen-tools">
              <button
                className="button secondary compact"
                disabled={!undo.length}
                onClick={() => {
                  const last = undo.at(-1)!;
                  setDraft(last.cues);
                  setSelected(last.line);
                  setUndo(undo.slice(0, -1));
                  setEditorError('');
                }}
              >
                Undo
              </button>
              <button
                className="button secondary compact"
                disabled={selected >= track.lines.length - 1}
                onClick={() => setSelected(selected + 1)}
              >
                Skip line
              </button>
              <button
                className="button secondary compact"
                disabled={!draft.some((c) => c.line === selected)}
                onClick={() => seek(selected)}
              >
                Preview line
              </button>
            </div>
            <p className="small">All lines · {(offset / 1000).toFixed(2)}s</p>
            <div className="listen-tools">
              <button
                className="button secondary compact"
                disabled={busy}
                onClick={() => setOffset(Math.max(-60000, offset - 250))}
              >
                All lines −0.25s
              </button>
              <button
                className="button secondary compact"
                disabled={busy}
                onClick={() => setOffset(Math.min(60000, offset + 250))}
              >
                All lines +0.25s
              </button>
            </div>
          </div>
        )}
        {!track.lines.length ? (
          <p className="muted">Play the recording, or add your own lyrics to follow along.</p>
        ) : !track.cues.length ? (
          <p className="muted small">Lyrics are ready to read. Sync lines to follow the recording.</p>
        ) : null}
        {word && (
          <aside className="listen-word">
            <strong>{word.term}</strong>
            {wordEntry && wordEntry.lemma !== word.term && <p className="muted small">{wordEntry.lemma}</p>}
            <p>{word.gloss}</p>
            {wordStatus && <small>{wordStatus}</small>}
            {wordEntry && (
              <AudioButton
                key={wordEntry.id}
                sense={wordEntry.id}
                locale={wordEntry.locale}
                kind="word"
                id={wordEntry.media.word_audio}
                text={wordEntry.lemma}
                label="Pronunciation"
                onPlayback={() => player.current?.pauseVideo()}
              />
            )}
            {ready && timedLines.has(word.line) && (
              <button className="button secondary compact" onClick={() => seek(word.line)}>
                Hear in context
              </button>
            )}
            <button className="button subtle compact" onClick={() => setWord(undefined)}>
              Close
            </button>
          </aside>
        )}
        {!follow && (
          <button
            className="button secondary compact"
            onClick={() => {
              setFollow(true);
              scrollToLine();
            }}
          >
            Back to current line
          </button>
        )}
        {!!track.lines.length && (
          <div className="listen-progress">
            <span>
              {current
                ? 'Line ' + (current.line + 1) + ' of ' + track.lines.length
                : track.lines.length + ' lines'}
            </span>
            <progress
              aria-label="Line position"
              value={current ? current.line + 1 : 0}
              max={track.lines.length}
            />
          </div>
        )}
        <div className="listen-lines" onWheel={() => setFollow(false)} onTouchMove={() => setFollow(false)}>
          {blind && (!revealed || !current) ? (
            <div className="listen-line current">
              <h2>{current ? 'What did you hear?' : 'Play a timed line to begin'}</h2>
              <button
                disabled={!current}
                className="button primary"
                onClick={() => {
                  player.current?.pauseVideo();
                  setRevealed(true);
                }}
              >
                Reveal line
              </button>
            </div>
          ) : (
            track.lines.map((_, index) =>
              blind && current?.line !== index ? null : (
                <div
                  data-line={index}
                  key={index}
                  ref={current?.line === index ? currentLine : undefined}
                  className={'listen-line' + (current?.line === index ? ' current' : '')}
                  aria-current={current?.line === index ? 'true' : undefined}
                >
                  <button
                    aria-label={'Replay line ' + (index + 1)}
                    disabled={!timedLines.has(index) || !ready}
                    className="lyric-seek"
                    onClick={() => seek(index)}
                  >
                    <Play size={14} fill="currentColor" />
                  </button>
                  <span lang={pack?.locale ?? 'pt-BR'}>
                    {rendered[index]}
                    {english && track.english && (!track.cues.length || current?.line === index) && (
                      <small className="lyric-english" lang="en">
                        {track.english[index]}
                      </small>
                    )}
                  </span>
                </div>
              ),
            )
          )}
        </div>
      </section>
      <Transport
        player={player}
        playing={playing}
        ready={ready}
        current={current}
        track={timeline}
        position={position}
        duration={duration}
        seek={seek}
        jump={jump}
        loop={loop}
        toggleLoop={() => {
          setLoop(!loop);
          setBlind(false);
          setHeld(undefined);
        }}
        blind={blind}
        toggleBlind={() => {
          setBlind(!blind);
          setLoop(false);
          setWord(undefined);
          setRevealed(false);
          setHeld(undefined);
          setFollow(true);
        }}
        english={english}
        toggleEnglish={() => void toggleEnglish()}
        rate={rate}
        rates={rates}
        locked={timing || textEdit}
        held={held !== undefined}
        loading={!!translating || busy}
      />
    </div>
  );
}
