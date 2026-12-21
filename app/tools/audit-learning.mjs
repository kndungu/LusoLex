// Audit a verified immutable vocabulary release and optional private source selections.
// Usage: node tools/audit-learning.mjs bundle.json [source-content.json]
import { readFile } from 'node:fs/promises';
import { verifyBundle } from '../src/pack.ts';
import { additionalExample, availableSkills, exerciseFormats, imageForEntry, isStudyReady, makePrompt, pictureGlosses, skills } from '../src/study.ts';

const [bundlePath, sourcePath] = process.argv.slice(2);
if (!bundlePath) throw new Error('Provide a vocabulary bundle and optionally a source selection file.');
const { pack } = await verifyBundle(JSON.parse(await readFile(bundlePath, 'utf8')));
let collections = [pack];

if (sourcePath) {
  const specification = JSON.parse(await readFile(sourcePath, 'utf8'));
  const byId = new Map(pack.entries.map((entry) => [entry.id, entry]));
  collections = (specification.sources ?? [specification]).map((source) => {
    const sourceContexts = {};
    const sourceAudioLocales = {};
    const entries = source.cards.map(({ sense, anchors }) => {
      const entry = byId.get(sense.id);
      if (!entry) throw new Error('Missing canonical sense ' + sense.id);
      const anchor = anchors[0];
      if (anchor) sourceContexts[entry.id] = {
        text: source.document.segments[anchor.segment].text, start: anchor.start, end: anchor.end,
      };
      if (entry.media.word_audio) sourceAudioLocales[entry.id] = entry.locale;
      return { ...entry, locale: sense.identityLocale ?? entry.locale, frequency: anchors.length };
    });
    return { ...pack, title: source.title, kind: 'source', locale: source.locale ?? pack.locale,
      entries, sourceContexts, sourceAudioLocales };
  });
}

const result = collections.map((collection) => {
  const ready = collection.entries.filter((entry) => isStudyReady(entry, collection));
  const counts = Object.fromEntries(skills.map((skill) => [skill, 0]));
  const enrichment = [];
  const enhancements = [];
  const formats = Object.fromEntries(exerciseFormats.map((format) => [format, 0]));
  let scaffolding = 0;
  let illustrated = 0;
  let extraContexts = 0;
  for (const entry of ready) {
    const applicable = availableSkills(entry, false, Boolean(collection.sourceContexts?.[entry.id]),
      collection.sourceAudioLocales?.[entry.id]);
    const supportedFormats = new Set();
    for (const skill of applicable) {
      const prompt = makePrompt(entry, skill, collection);
      if (!prompt.answers.length || !prompt.answers[0]) throw new Error('Missing answer for ' + entry.id);
      counts[skill]++;
      for (const repetition of [0, 1, 2, 3]) {
        const variation = makePrompt(entry, skill, collection, { repetition, contextVariant: repetition, scaffold: true, spelling: true });
        if (variation.format) supportedFormats.add(variation.format);
      }
    }
    for (const format of supportedFormats) formats[format]++;
    if (makePrompt(entry, 'meaning', collection, { scaffold: true }).choices) scaffolding++;
    if (imageForEntry(entry)) illustrated++;
    if (additionalExample(entry)) extraContexts++;
    const optional = [];
    if (!imageForEntry(entry) && pictureGlosses.has(entry.gloss.toLowerCase().trim())) optional.push('concrete-word-illustration');
    if (!additionalExample(entry)) optional.push('additional-original-example');
    if (applicable.includes('production-native') && !supportedFormats.has('definition')) optional.push('portuguese-definition');
    if (optional.length) enhancements.push({ id: entry.id, frequency: entry.frequency ?? 0, needs: optional });
  }
  for (const entry of collection.entries) {
    const needs = [];
    if (!entry.example) needs.push('original-example');
    if (!entry.media.word_audio) needs.push('word-audio');
    if (!entry.media.example_audio) needs.push('example-audio');
    if (!entry.pronunciation) needs.push('verified-ipa');
    if (!imageForEntry(entry) && !entry.media.no_image_reason) needs.push('visual-context-decision');
    if (needs.length) enrichment.push({ id: entry.id, frequency: entry.frequency ?? 0, needs });
  }
  enrichment.sort((a, b) => b.frequency - a.frequency || a.id.localeCompare(b.id));
  enhancements.sort((a, b) => b.frequency - a.frequency || a.id.localeCompare(b.id));
  return { title: collection.title, total: collection.entries.length, ready: ready.length, counts,
    scaffolding, illustrated, extraContexts, formats, enhancementCounts: Object.fromEntries([...new Set(enhancements.flatMap(({ needs }) => needs))].map((need) => [need, enhancements.filter(({ needs }) => needs.includes(need)).length])), enhancements, enrichment };
});
console.log(JSON.stringify(result, null, 2));
