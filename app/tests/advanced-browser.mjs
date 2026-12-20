import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const url = process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4173/';
const screenshots = process.env.LUSOLEX_SCREENSHOTS;
const browser = await chromium.launch({ executablePath: process.env.LUSOLEX_CHROME, headless: true,
  args: ['--disable-background-networking'] });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 30000 });
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const introducedAt = new Date(Date.now() - 30 * 86400000).toISOString();
  const backup = {
    format: 'lusolex-backup', version: 3, exportedAt: new Date().toISOString(),
    settings: { dailyNew: 10, retention: .9, timezone: 'Europe/Lisbon', spoilers: false },
    releases: ['practice@1.0.0'], reviews: [],
    introductions: [{ entryId: 'demo-janela', introducedAt }],
    seeds: [{ entryId: 'demo-janela', skill: 'sentence-production', due: introducedAt }],
  };
  await page.getByLabel('Select a backup').setInputFiles({
    name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page.getByRole('heading', { name: 'Backup contents' }).waitFor();
  await page.getByRole('button', { name: 'Merge backup' }).click();
  await page.getByRole('link', { name: 'Progress', exact: true }).click();
  await page.getByRole('heading', { name: 'Your vocabulary skills' }).waitFor();
  await page.getByRole('button', { name: /Sentence practice/ }).click();
  await page.getByRole('button', { name: 'Practise due cards' }).click();
  await page.getByRole('heading', { name: 'Make your own sentence' }).waitFor();
  await page.getByLabel('Your sentence (optional)').fill('A minha janela é grande.');
  await page.getByRole('button', { name: 'Show reference' }).click();
  await page.getByText('A janela está aberta.', { exact: true }).waitFor();
  if (screenshots) {
    await mkdir(screenshots, { recursive: true });
    await page.screenshot({ path: resolve(screenshots, 'sentence-mobile.png'), fullPage: true });
  }
  await page.getByRole('button', { name: 'Good', exact: true }).click();
  await page.getByText('Self-assessment recorded', { exact: true }).waitFor();
  await context.setOffline(true);
  await page.reload();
  await page.getByText('Self-assessment recorded', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Finish session' }).click();
  await page.getByRole('link', { name: 'Progress', exact: true }).click();
  await page.getByRole('heading', { name: 'Long-term recall' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (screenshots) await page.screenshot({ path: resolve(screenshots, 'progress-mobile.png'), fullPage: true });
  assert.deepEqual(errors, []);
  console.log('PASS advanced sentence exercise, targeted review, self-rated feedback, offline completion, skill dashboard and mobile layout');
} finally { await browser.close(); }
