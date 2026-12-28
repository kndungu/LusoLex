import { z } from 'zod';
import { importSource, isCuratedSource, type SourceMap } from '../source-pack';
import type { Pack } from '../pack';

export const listenEnabled = import.meta.env.VITE_LUSOLEX_LISTEN === 'true' || (import.meta.env.VITE_LUSOLEX_LISTEN !== 'false' && import.meta.env.VITE_LUSOLEX_SOURCE_PACKS === 'true');
export const videoSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const millis = z.number().int().min(0).max(86_400_000);
export const cueSchema = z.object({ line: z.number().int().nonnegative(), startMs: millis, endMs: millis.optional() });
export const trackSchema = z.object({
  videoId: videoSchema,
  lines: z.array(z.string().min(1).max(4000)).max(3000),
  cues: z.array(cueSchema).max(3000),
  offsetMs: z.number().int().min(-60000).max(60000),
}).superRefine((track, ctx) => {
  track.cues.forEach((cue, i) => {
    if (cue.line >= track.lines.length || (cue.endMs !== undefined && cue.endMs <= cue.startMs)
      || (i > 0 && (cue.startMs <= track.cues[i-1].startMs || (track.cues[i-1].endMs ?? 0) > cue.startMs))) {
      ctx.addIssue({ code: 'custom', message: 'Invalid or overlapping lyric cue', path: ['cues', i] });
    }
  });
});
export const companionSchema = z.object({
  collectionId: z.string().regex(/^source-[a-f0-9]{64}$/),
  revision: z.number().int().nonnegative(),
  active: videoSchema.nullable(),
  tracks: z.array(trackSchema).max(20),
  mutationId: z.uuid().optional(),
}).superRefine((value, ctx) => {
  const ids = value.tracks.map(track => track.videoId);
  if (new Set(ids).size !== ids.length || (value.active && !ids.includes(value.active))) {
    ctx.addIssue({ code: 'custom', message: 'Invalid recording selection' });
  }
});
export type Companion = z.infer<typeof companionSchema>;
export type Track = z.infer<typeof trackSchema>;
export type Cue = z.infer<typeof cueSchema>;
export const candidateSchema = z.object({
  videoId: videoSchema, title: z.string(), channel: z.string(), channelId: z.string(),
  eligible: z.boolean(), duration: z.string().optional(),
});
export type Candidate = z.infer<typeof candidateSchema>;
export function parseVideoId(input: string): string {
  const value = input.trim();
  if (videoSchema.safeParse(value).success) return value;
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Paste a valid YouTube video link.'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use an HTTPS YouTube link.');
  const host = url.hostname;
  const parts = url.pathname.split('/').filter(Boolean);
  const id = host === 'youtu.be' ? parts[0]
    : ['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com'].includes(host)
      ? url.pathname === '/watch' ? url.searchParams.get('v') : ['shorts','embed','live'].includes(parts[0]) ? parts[1] : null
      : null;
  if (!videoSchema.safeParse(id).success) throw new Error('Paste a valid YouTube video link.');
  return id!;
}

export function songPack(pack: Pack, map?: SourceMap) {
  return pack.kind === 'source' && (map?.document.type === 'song'
    || ['vitoria-sc','sporting-chant','sporting-march'].includes(pack.cover ?? ''));
}
export function lyricsFromSource(map?: SourceMap): Pick<Track,'lines'|'cues'> {
  if (!map || isCuratedSource(map.document) || !['song','subtitles'].includes(map.document.type)) return { lines: [], cues: [] };
  // Timing belongs to a particular recording. Explicit imports may attach timestamps.
  return { lines: map.document.segments.map(segment => segment.text), cues: [] };
}
export function lyricImport(input: string): Pick<Track,'lines'|'cues'|'offsetMs'> {
  if (new TextEncoder().encode(input).length > 100_000) throw new Error('Lyrics must be under 100 KB.');
  const text = input.replace(/^\uFEFF/, '').normalize('NFC');
  if (/^\s*\d*\s*\n?\s*\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->/m.test(text) || /^WEBVTT/m.test(text)) {
    const source = importSource('subtitles', text);
    return { lines: source.segments.map(s => s.text), cues: source.segments.flatMap((s,line) => s.location.type === 'time'
      ? [{line,startMs:s.location.start,endMs:s.location.end}] : []), offsetMs: 0 };
  }
  const lines: string[] = [], cues: Cue[] = [];
  const offsetMs = -(Number(text.match(/^\[offset:([+-]?\d+)\]/mi)?.[1]) || 0);
  let timed = false;
  for (const raw of text.split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    const line = raw.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g,'').trim();
    if (!line || /^\[[a-z]+:.*\]$/i.test(line)) continue;
    if (tags.length) timed = true;
    if (!tags.length) lines.push(line);
    for (const tag of tags) {
      if (Number(tag[2]) >= 60) throw new Error('Invalid LRC seconds.');
      const startMs = Number(tag[1])*60000 + Number(tag[2])*1000 + Number((tag[3] ?? '').padEnd(3,'0'));
      cues.push({line:lines.length,startMs}); lines.push(line);
    }
  }
  if (timed && cues.length !== lines.length) throw new Error('Some LRC lines lack timestamps. Supply complete timed lyrics or plain text.');
  if (timed) {
    cues.sort((a,b)=>a.startMs-b.startMs);
    const ordered = cues.map(cue=>lines[cue.line]);
    return { lines:ordered, cues:cues.map((cue,line)=>({...cue,line})), offsetMs };
  }
  return { lines, cues: [], offsetMs: 0 };
}
export function activeCue(track: Track, positionMs: number, durationMs: number): Cue | undefined {
  const time = positionMs - track.offsetMs;
  let low = 0, high = track.cues.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (track.cues[mid].startMs <= time) low = mid + 1; else high = mid - 1;
  }
  const cue = track.cues[high];
  if (!cue) return;
  const next = track.cues[high+1];
  const end = cue.endMs ?? (next?.line === cue.line+1 ? next.startMs : cue.line === track.lines.length-1 ? durationMs-track.offsetMs : cue.startMs);
  return time < end ? cue : undefined;
}
