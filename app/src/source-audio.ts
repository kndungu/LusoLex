import { sourceDocumentSchema, type SourceDocument } from './source-pack';

const sampleRate = 16_000;
const maxDuration = 180;
type Transcript = { text: string; chunks?: { text: string; timestamp: [number, number | null] }[] };
type Segment = SourceDocument['segments'][number];

async function durationOf(file: File) {
  const element = document.createElement('video');
  const source = URL.createObjectURL(file);
  try {
    return await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The recording could not be opened.')), 12_000);
      element.onloadedmetadata = () => { clearTimeout(timer); resolve(element.duration); };
      element.onerror = () => { clearTimeout(timer); reject(new Error('This recording format is not supported on this device.')); };
      element.preload = 'metadata';
      element.src = source;
    });
  } finally {
    element.removeAttribute('src');
    URL.revokeObjectURL(source);
  }
}

async function transcribe(samples: Float32Array<ArrayBuffer>, report: (message: string) => void) {
  const worker = new Worker(new URL('./source-audio-worker.ts', import.meta.url), { type: 'module' });
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await new Promise<Transcript>((resolve, reject) => {
      const unavailable = () => reject(new Error('Transcription is unavailable on this device. You can import the transcript or subtitles instead.'));
      timer = setTimeout(() => reject(new Error('Transcription timed out. Try a shorter recording.')), 180_000);
      worker.onerror = unavailable;
      worker.onmessage = ({ data }: MessageEvent<{ progress?: string; failed?: boolean; result?: Transcript }>) => {
        if (data.progress) report(data.progress);
        if (data.failed) unavailable();
        if (data.result) resolve(data.result);
      };
      worker.postMessage(samples, [samples.buffer]);
    });
  } finally {
    clearTimeout(timer!);
    worker.terminate();
  }
}

export async function importRecording(file: File, report: (message: string) => void): Promise<SourceDocument> {
  const metadataDuration = await durationOf(file);
  if (Number.isFinite(metadataDuration) && metadataDuration > maxDuration) {
    throw new Error('Choose a recording up to 3 minutes.');
  }
  report('Preparing the audio…');
  const context = new OfflineAudioContext(1, 1, sampleRate);
  const buffer = await context.decodeAudioData(await file.arrayBuffer()).catch(() => {
    throw new Error('The browser could not decode this recording. Try MP3 or WAV.');
  });
  const duration = buffer.duration;
  if (duration <= 0 || duration > maxDuration) throw new Error('Choose a recording up to 3 minutes.');
  const samples = new Float32Array(buffer.length);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const input = buffer.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) samples[i] += input[i] / buffer.numberOfChannels;
  }
  const transcript = await transcribe(samples, report);
  const chunks = transcript.chunks?.length ? transcript.chunks : [{ text: transcript.text, timestamp: [0, null] as const }];
  const segments = chunks.flatMap(({ text, timestamp: [start, end] }, index): Segment[] => {
    if (!text.trim()) return [];
    const startMs = Math.max(0, Math.round(start * 1000));
    const endMs = end === null ? null : Math.min(Math.round(duration * 1000), Math.round(end * 1000));
    return [{ text: text.trim().normalize('NFC'), location: endMs !== null && endMs > startMs
      ? { type: 'time', start: startMs, end: endMs }
      : { type: 'line', number: index + 1 } }];
  });
  if (!segments.length) throw new Error('No speech was transcribed. You can paste lyrics or a transcript.');
  return sourceDocumentSchema.parse({ type: 'audio', extractor: 'Whisper Tiny multilingual · automatic transcript', segments });
}
