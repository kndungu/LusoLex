type TranslatorAPI = {
  availability(options: object): Promise<string>;
  create(options: object): Promise<{ translate(s: string): Promise<string>; destroy(): void }>;
};
const failure = 'English is unavailable. Check your connection and free storage, then retry from Listen.';
export async function translateLines(
  lines: string[],
  report: (message: string) => void,
  signal: AbortSignal,
) {
  const unique = [...new Set(lines)];
  if (!unique.length) return [];
  if (unique.some((line) => line.length > 500))
    throw new Error('Split long lyrics into shorter lines before translating.');
  const expand = (texts: string[]) => {
    if (texts.length !== unique.length || texts.some((s) => !s.trim())) throw new Error(failure);
    const index = new Map(unique.map((line, i) => [line, texts[i]]));
    return lines.map((line) => index.get(line)!);
  };
  const progress = (count: number) => report('Translating on this device · ' + count + ' / ' + unique.length);
  const api = (globalThis as typeof globalThis & { Translator?: TranslatorAPI }).Translator;
  const pair = { sourceLanguage: 'pt', targetLanguage: 'en' };
  signal.throwIfAborted();
  if (api && (await api.availability(pair).catch(() => 'unavailable')) === 'available') {
    const engine = await api.create({ ...pair, signal });
    try {
      const translated = [];
      for (const line of unique) {
        signal.throwIfAborted();
        translated.push((await engine.translate(line)).trim());
        progress(translated.length);
      }
      return expand(translated);
    } finally {
      engine.destroy();
    }
  }
  signal.throwIfAborted();
  report('Preparing on-device English · first download about 115 MB');
  const worker = new Worker(new URL('./english-worker.ts', import.meta.url), { type: 'module' });
  let timer: number | undefined;
  try {
    return expand(
      await new Promise<string[]>((resolve, reject) => {
        const fail = () => reject(new Error(failure));
        const reset = () => {
          clearTimeout(timer);
          timer = window.setTimeout(fail, 120000);
        };
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        worker.onerror = fail;
        worker.onmessage = ({ data }) => {
          if (data.failed) fail();
          else if (data.result) resolve(data.result);
          else {
            reset();
            progress(data.done);
          }
        };
        reset();
        worker.postMessage(unique);
      }),
    );
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
