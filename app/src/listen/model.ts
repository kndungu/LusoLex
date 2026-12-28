import { z } from 'zod';
import { importSource, isCuratedSource, type SourceMap } from '../source-pack';
import type { Pack } from '../pack';

export const listenEnabled =
  import.meta.env.VITE_LUSOLEX_LISTEN === 'true' ||
  (import.meta.env.VITE_LUSOLEX_LISTEN !== 'false' && import.meta.env.VITE_LUSOLEX_SOURCE_PACKS === 'true');
export const videoSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const millis = z.number().int().min(0).max(86_400_000);
export const cueSchema = z.object({
  line: z.number().int().nonnegative(),
  startMs: millis,
  endMs: millis.optional(),
  wordStarts: z.array(millis).max(4000).optional(),
});
const timingSchema = z.object({
  cues: z.array(cueSchema).max(3000),
  offsetMs: z.number().int().min(-60000).max(60000),
});
export type TimingDraft = NonNullable<Track['timingDraft']>;
export const trackSchema = z
  .object({
    localHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    english: z.array(z.string().min(1).max(4000)).max(3000).optional(),
    videoId: videoSchema,
    lines: z.array(z.string().min(1).max(4000)).max(3000),
    ...timingSchema.shape,
    timingDraft: timingSchema.extend({ selected: z.number().int().nonnegative() }).optional(),
  })
  .superRefine((track, ctx) => {
    if (track.english && track.english.length !== track.lines.length)
      ctx.addIssue({ code: 'custom', message: 'English lines do not match' });
    if (track.timingDraft && track.timingDraft.selected >= track.lines.length)
      ctx.addIssue({ code: 'custom', message: 'Invalid selected lyric' });
    for (const { cues } of [track, ...(track.timingDraft ? [track.timingDraft] : [])])
      cues.forEach((cue, i) => {
        if (
          cue.line >= track.lines.length ||
          (cue.endMs !== undefined && cue.endMs <= cue.startMs) ||
          (i > 0 && (cue.startMs <= cues[i - 1].startMs || (cues[i - 1].endMs ?? 0) > cue.startMs))
        ) {
          ctx.addIssue({ code: 'custom', message: 'Invalid or overlapping lyric cue', path: ['cues', i] });
        }
      });
  });
export const companionSchema = z
  .object({
    sourceTiming: z
      .object({
        hash: z.string(),
        cues: z.array(cueSchema).max(3000),
        offsetMs: z.number().int().min(-60000).max(60000),
      })
      .optional(),
    sourceEnglish: z
      .object({ hash: z.string(), lines: z.array(z.string().min(1).max(4000)).max(3000) })
      .optional(),
    collectionId: z.string().regex(/^source-[a-f0-9]{64}$/),
    revision: z.number().int().nonnegative(),
    active: videoSchema.nullable(),
    tracks: z.array(trackSchema).max(20),
    mutationId: z.uuid().optional(),
  })
  .superRefine((value, ctx) => {
    const ids = value.tracks.map((track) => track.videoId);
    if (new Set(ids).size !== ids.length || (value.active && !ids.includes(value.active))) {
      ctx.addIssue({ code: 'custom', message: 'Invalid recording selection' });
    }
  });
export type Companion = z.infer<typeof companionSchema>;
export type Track = z.infer<typeof trackSchema>;
export type Cue = z.infer<typeof cueSchema>;
export const candidateSchema = z.object({
  videoId: videoSchema,
  title: z.string(),
  channel: z.string(),
  channelId: z.string(),
  eligible: z.boolean(),
  duration: z.string().optional(),
});
export type Candidate = z.infer<typeof candidateSchema>;
export function parseVideoId(input: string): string {
  const value = input.trim();
  if (videoSchema.safeParse(value).success) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Paste a valid YouTube video link.');
  }
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('Use an HTTPS YouTube link.');
  const host = url.hostname;
  const parts = url.pathname.split('/').filter(Boolean);
  const id =
    host === 'youtu.be'
      ? parts[0]
      : ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)
        ? url.pathname === '/watch'
          ? url.searchParams.get('v')
          : ['shorts', 'embed', 'live'].includes(parts[0])
            ? parts[1]
            : null
        : null;
  if (!videoSchema.safeParse(id).success) throw new Error('Paste a valid YouTube video link.');
  return id!;
}

export function songPack(pack: Pack, map?: SourceMap) {
  return (
    pack.kind === 'source' &&
    (map?.document.type === 'song' ||
      map?.document.type === 'audio' ||
      ['vitoria-sc', 'sporting-chant', 'sporting-march'].includes(pack.cover ?? ''))
  );
}
export function lyricsFromSource(map?: SourceMap): Pick<Track, 'lines' | 'cues'> {
  if (!map || isCuratedSource(map.document) || !['song', 'subtitles', 'audio'].includes(map.document.type))
    return { lines: [], cues: [] };
  // Timing belongs to a particular recording. Explicit imports may attach timestamps.
  return { lines: map.document.segments.map((segment) => segment.text), cues: [] };
}
export function lyricImport(input: string): Pick<Track, 'lines' | 'cues' | 'offsetMs'> {
  if (new TextEncoder().encode(input).length > 100_000) throw new Error('Lyrics must be under 100 KB.');
  const text = input.replace(/^\uFEFF/, '').normalize('NFC');
  if (/^\s*\d*\s*\n?\s*\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->/m.test(text) || /^WEBVTT/m.test(text)) {
    const source = importSource('subtitles', text);
    return {
      lines: source.segments.map((s) => s.text),
      cues: source.segments.flatMap((s, line) =>
        s.location.type === 'time' ? [{ line, startMs: s.location.start, endMs: s.location.end }] : [],
      ),
      offsetMs: 0,
    };
  }
  const lines: string[] = [],
    cues: Cue[] = [];
  const offsetMs = -(Number(text.match(/^\[offset:([+-]?\d+)\]/im)?.[1]) || 0);
  let timed = false;
  for (const raw of text.split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    const marked = raw.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '').trim();
    const wordTags = [...marked.matchAll(/<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g)];
    const line = marked.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
    if (!line || /^\[[a-z]+:.*\]$/i.test(line)) continue;
    if (tags.length) timed = true;
    if (!tags.length) lines.push(line);
    for (const tag of tags) {
      if (Number(tag[2]) >= 60) throw new Error('Invalid LRC seconds.');
      const startMs = Number(tag[1]) * 60000 + Number(tag[2]) * 1000 + Number((tag[3] ?? '').padEnd(3, '0'));
      const words = line.split(/\s+/);
      const relative = wordTags.map(
        (t) => Number(t[1]) * 60000 + Number(t[2]) * 1000 + Number((t[3] ?? '').padEnd(3, '0')) - startMs,
      );
      // Only highlight words when every token has a supplied timestamp.
      const precise =
        relative.length >= words.length &&
        tags.length === 1 &&
        words.every((word, i) => {
          const tag = wordTags[i];
          return (
            marked.slice(tag.index! + tag[0].length, wordTags[i + 1]?.index).trim() === word &&
            Number(tag[2]) < 60 &&
            relative[i] >= 0 &&
            (!i || relative[i] >= relative[i - 1])
          );
        });
      cues.push({
        line: lines.length,
        startMs,
        ...(precise ? { wordStarts: relative.slice(0, words.length) } : {}),
      });
      lines.push(line);
    }
  }
  if (timed && cues.length !== lines.length)
    throw new Error('Some LRC lines lack timestamps. Supply complete timed lyrics or plain text.');
  if (timed) {
    cues.sort((a, b) => a.startMs - b.startMs);
    const ordered = cues.map((cue) => lines[cue.line]);
    return { lines: ordered, cues: cues.map((cue, line) => ({ ...cue, line })), offsetMs };
  }
  return { lines, cues: [], offsetMs: 0 };
}
export function activeCue(track: Track, positionMs: number, durationMs: number): Cue | undefined {
  const time = positionMs - track.offsetMs;
  let low = 0,
    high = track.cues.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (track.cues[mid].startMs <= time) low = mid + 1;
    else high = mid - 1;
  }
  const cue = track.cues[high];
  if (!cue) return;
  const next = track.cues[high + 1];
  const end =
    cue.endMs ??
    (next?.line === cue.line + 1
      ? next.startMs
      : cue.line === track.lines.length - 1
        ? durationMs - track.offsetMs
        : cue.startMs);
  return time < end ? cue : undefined;
}

// Corrections keep the occurrence-based timeline. A replacement needs explicit consent.
export function editLyrics(track: Track, text: string, reset = false): Track {
  const imported = lyricImport(text);
  track = { ...track, timingDraft: undefined };
  if (!imported.lines.length) throw new Error('Add at least one line before saving.');
  if (
    track.english &&
    (track.lines.length !== imported.lines.length ||
      track.lines.some((line, i) => line !== imported.lines[i]))
  )
    track = { ...track, english: undefined };
  if (!reset && !imported.cues.length && track.cues.length) {
    if (imported.lines.length !== track.lines.length) {
      throw new Error('The line count changed. Choose Reset timing to replace the current marks.');
    }
    return trackSchema.parse({
      ...track,
      lines: imported.lines,
      cues: track.cues.map((c) =>
        track.lines[c.line] === imported.lines[c.line] ? c : { ...c, wordStarts: undefined },
      ),
    });
  }
  return trackSchema.parse({ ...track, ...imported });
}

type Term = { id: string; lemma: string; forms: string[] };
export function termIndex(entries: Term[]) {
  const index = new Map<string, string | null>();
  for (const entry of entries)
    for (const term of [entry.lemma, ...entry.forms]) {
      const key = term.trim().toLowerCase();
      if (key) index.set(key, index.has(key) && index.get(key) !== entry.id ? null : entry.id);
    }
  return index;
}
export function lineMatches(line: string, index: ReturnType<typeof termIndex>) {
  const lower = line.toLowerCase();
  const matches = [];
  for (const [term, id] of index) {
    if (!id) continue;
    let start = lower.indexOf(term);
    while (start >= 0) {
      const end = start + term.length;
      if (!/[\p{L}\p{M}]/u.test(line[start - 1] ?? '') && !/[\p{L}\p{M}]/u.test(line[end] ?? ''))
        matches.push({ start, end, id });
      start = lower.indexOf(term, end);
    }
  }
  return matches;
}
