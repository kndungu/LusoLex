import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const url = process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4173/';
const path = process.env.LUSOLEX_DRAFT_BUNDLE;
assert.ok(path, 'Set LUSOLEX_DRAFT_BUNDLE to the supplied draft pack');
const browser = await chromium.launch({
  executablePath: process.env.LUSOLEX_CHROME || undefined,
  headless: true,
  args: ['--disable-background-networking'],
});
try {
  const local = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await local.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Select a collection pack').setInputFiles(path);
  await page.getByText('Cidade de Deus (text draft) is available offline.', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await page.getByText('Draft film vocabulary.', { exact: false }).waitFor();
  await page.getByRole('button',{name:'Browse words'}).click();
  await page.getByText('40 words', { exact: true }).waitFor();
  await page.getByRole('textbox', { name: 'Search words' }).fill('a gente');
  await page.getByRole('button', { name: /a gente/ }).click();
  await page.getByText('A gente decidiu consertar a bicicleta em vez de comprar outra.').waitFor();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 15_000 });
  await local.setOffline(true);
  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await page.getByRole('heading', { name: 'Cidade de Deus', exact: true }).waitFor();
  const cover = page.locator('.hero-cover img');
  await cover.evaluate(async (image) => {
    await image.decode();
    const stored = await caches.match(image.currentSrc, { ignoreSearch: true });
    if (!stored?.ok) throw new Error('Film room cover is missing from the offline precache');
  });
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: 'dark' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.getByRole('button', { name: 'Start learning' }).click();
  await page.getByRole('heading', { name: 'o', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('textbox', { name: 'Your answer' }).fill('the');
  await page.getByRole('button', { name: 'Check answer' }).click();
  await page.getByText('Correct', { exact: true }).waitFor();
  await page.reload();
  await page.getByText('Correct', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('heading', { name: 'não', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Select a collection pack').setInputFiles(path);
  await page.getByText('This pack version is already installed.', { exact: true }).waitFor();
  const result = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const download = await result;
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.ok(exported.reviews.some((review) => review.entryId === 'cdd-br-definite' && review.result === 'correct'));
  assert.deepEqual(errors, []);
  console.log('PASS 40-entry film draft import, expression search, offline study and resume, idempotent reimport with progress');
} finally {
  await browser.close();
}
