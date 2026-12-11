import { sourceDocumentSchema, SOURCE_MAX_BYTES, type SourceDocument } from './source-pack';

export type FileSourceType = 'epub' | 'pdf' | 'image' | 'audio';
export const isFileSource = (value: string): value is FileSourceType => ['epub', 'pdf', 'image', 'audio'].includes(value);
const maxPages = 30;
const maxFileBytes = 20_000_000;
const maxExtractedBytes = 12_000_000;
type Segment = SourceDocument['segments'][number];

function range(total: number, start: number, end?: number) {
  const last = end ?? Math.min(total, start + maxPages - 1);
  if (!Number.isInteger(start) || !Number.isInteger(last) || start < 1 || last < start || last > total || last - start >= maxPages) {
    throw new Error(`Choose a range of up to ${maxPages} from the ${total} available pages or chapters.`);
  }
  return { start, last };
}

function addText(segments: Segment[], text: string, location: Segment['location']) {
  const paragraphs = text.normalize('NFC').trim().match(/[\s\S]{1,4000}/g) ?? [];
  for (const paragraph of paragraphs) {
    if (paragraph.trim()) segments.push({ text: paragraph, location });
  }
}

async function extractPdf(file: File, start: number, end: number | undefined, report: (message: string) => void) {
  const [pdf, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({ data: await file.arrayBuffer(), enableXfa: false });
  try {
    const document = await task.promise;
    const pages = range(document.numPages, start, end);
    const segments: Segment[] = [];
    for (let number = pages.start; number <= pages.last; number++) {
      report(`Reading PDF page ${number} of ${pages.last}…`);
      const page = await document.getPage(number);
      try {
        const { items } = await page.getTextContent();
        let line = '';
        for (const item of items) {
          if (!('str' in item)) continue;
          line += (line && !line.endsWith(' ') && !item.str.startsWith(' ') ? ' ' : '') + item.str;
          if (item.hasEOL) { addText(segments, line, { type: 'page', number }); line = ''; }
        }
        addText(segments, line, { type: 'page', number });
      } finally { page.cleanup(); }
    }
    return segments;
  } finally { await task.destroy(); }
}

function markup(data: Uint8Array | undefined) {
  if (!data) throw new Error('The EPUB is missing a required document.');
  const document = new DOMParser().parseFromString(new TextDecoder().decode(data), 'application/xml');
  if (document.querySelector('parsererror')) throw new Error('The EPUB contains unreadable markup.');
  return document;
}

function relativeEpubPath(base: string, href: string) {
  const offline = 'https://epub.invalid/';
  const resolved = new URL(href, new URL(base, offline));
  if (resolved.origin !== offline.slice(0, -1)) throw new Error('The EPUB points to external content.');
  return decodeURIComponent(resolved.pathname.slice(1));
}

async function extractEpub(file: File, start: number, end: number | undefined, report: (message: string) => void) {
  const { unzipSync } = await import('fflate');
  let size = 0;
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter({ name, originalSize }) {
    if (!/\.(?:xml|opf|xhtml|html|htm)$/i.test(name)
      || name.split('/').some((part) => part === '..' || part === '.')
      || name.startsWith('/') || name.includes('\\')) return false;
    size += originalSize;
    if (size > maxExtractedBytes) throw new Error('The EPUB contains too much text to unpack on this device.');
    return true;
  } });
  if (Object.hasOwn(files, 'META-INF/encryption.xml')) throw new Error('Choose an EPUB without content protection.');
  const container = markup(files['META-INF/container.xml']);
  const root = container.getElementsByTagNameNS('*', 'rootfile')[0]?.getAttribute('full-path');
  if (!root || !Object.hasOwn(files, root)) throw new Error('The EPUB reading order is missing.');
  const packageDoc = markup(files[root]);
  const resources = new Map(Array.from(packageDoc.getElementsByTagNameNS('*', 'item'))
    .filter((item) => item.getAttribute('media-type') === 'application/xhtml+xml' && !item.getAttribute('properties')?.split(/\s+/).includes('nav'))
    .map((item) => [item.getAttribute('id'), item.getAttribute('href')]));
  const spine = Array.from(packageDoc.getElementsByTagNameNS('*', 'itemref')).flatMap((item) => {
    const href = resources.get(item.getAttribute('idref'));
    return href ? [relativeEpubPath(root, href)] : [];
  });
  const chapters = range(spine.length, start, end);
  const segments: Segment[] = [];
  for (let number = chapters.start; number <= chapters.last; number++) {
    report(`Reading EPUB section ${number} of ${chapters.last}…`);
    const path = spine[number - 1];
    const chapter = markup(Object.hasOwn(files, path) ? files[path] : undefined);
    const body = chapter.getElementsByTagNameNS('*', 'body')[0];
    if (!body) continue;
    for (const element of Array.from(body.querySelectorAll('script, style, nav, iframe, svg'))) element.remove();
    const paragraphs = Array.from(body.querySelectorAll('p, h1, h2, h3, h4, blockquote, li'))
      .filter((element) => !element.querySelector('p, h1, h2, h3, h4, blockquote, li'));
    for (const element of paragraphs.length ? paragraphs : [body]) {
      addText(segments, (element.textContent ?? '').replace(/\s+/gu, ' '), { type: 'chapter', number });
    }
  }
  return segments;
}

async function extractImage(file: File, report: (message: string) => void) {
  const [tesseract, script] = await Promise.all([import('tesseract.js'), import('tesseract.js/dist/worker.min.js?url')]);
  const image = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) { image.close(); throw new Error('Image processing is unavailable on this device.'); }
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  report('Loading the Portuguese OCR model…');
  const worker = await tesseract.createWorker('por', 1, {
    workerPath: script.default, workerBlobURL: false,
    logger: ({ status, progress }) => {
      if (status === 'recognizing text') report(`Reading image… ${Math.round(progress * 100)}%`);
    },
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.AUTO });
    const { data } = await worker.recognize(canvas, {}, { blocks: true });
    const lines = data.blocks?.flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines)) ?? [];
    const segments: Segment[] = [];
    for (const { bbox, text, confidence } of lines) {
      const { x0, y0, x1, y1 } = bbox;
      if (x1 <= x0 || y1 <= y0) continue;
      addText(segments, text, { type: 'region', x: Math.round(x0 / scale), y: Math.round(y0 / scale),
        width: Math.max(1, Math.round((x1 - x0) / scale)), height: Math.max(1, Math.round((y1 - y0) / scale)),
        confidence });
    }
    return segments;
  } finally { await worker.terminate(); }
}

export async function importSourceFile(type: FileSourceType, file: File, start: number, end: number | undefined,
  report: (message: string) => void): Promise<SourceDocument> {
  if (file.size > maxFileBytes) throw new Error('Choose a source file up to 20 MB.');
  if (type === 'audio') return (await import('./source-audio')).importRecording(file, report);
  const segments = type === 'pdf' ? await extractPdf(file, start, end, report)
    : type === 'epub' ? await extractEpub(file, start, end, report) : await extractImage(file, report);
  if (!segments.length) {
    if (type === 'pdf') throw new Error('These PDF pages have no selectable text. Open a screenshot as an image for OCR.');
    throw new Error('No readable text was found in the selected source.');
  }
  if (new TextEncoder().encode(segments.map(({ text }) => text).join('\n')).byteLength > SOURCE_MAX_BYTES) {
    throw new Error('Choose a shorter range so the extracted text fits in a personal source pack.');
  }
  return sourceDocumentSchema.parse({ type, segments });
}
