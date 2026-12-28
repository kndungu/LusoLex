import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
const url = process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4174/';
const browser = await chromium.launch({ executablePath: process.env.LUSOLEX_CHROME, headless: true, args: ['--disable-background-networking'] });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const now = new Date(), past = new Date(Date.UTC(now.getUTCFullYear()-1, 5, 15, 12));
  const date = past.toISOString().slice(0, 10);
  const review = at => { const sessionId = randomUUID(); return { id: `${sessionId}:0`, entryId: 'demo-janela', skill: 'meaning', at, sessionId, answer: 'window', result: 'correct', retention: .9, rating: 3 }; };
  const backup = { format: 'lusolex-backup', version: 3, exportedAt: now.toISOString(), settings: { dailyNew: 10, retention: .9, timezone: 'Europe/Lisbon', spoilers: false }, releases: [], reviews: [review(past.toISOString()), review(now.toISOString())], introductions: [], seeds: [] };
  await page.getByLabel('Select a backup').setInputFiles({ name: 'activity.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await page.getByRole('button', { name: 'Merge backup' }).click();
  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await page.getByRole('heading', { name: '29 answers to go' }).waitFor();
  await page.getByRole('link', { name: 'Full history' }).click();
  assert.equal(await page.getByRole('button',{name:'Month',exact:true}).getAttribute('aria-pressed'),'true');
  for (const name of ['New words','Sentences','Answers']) {
    await page.getByRole('group',{name:'Study measure'}).getByRole('button',{name}).click();
    assert.ok((await page.locator('.daily-result').innerText()).toLowerCase().includes(name.toLowerCase()));
  }
  await page.getByRole('button', { name: 'Lifetime', exact: true }).click();
  assert.equal(await page.locator('.month-volume i').count(),2);
  await page.locator('.lifetime-months button:has(i)').last().click();
  assert.equal(await page.locator('.activity-days i').count(),1);
  await page.getByRole('button', { name: 'Lifetime', exact: true }).click();
  await page.getByRole('heading', { name: '2 answers', exact: true }).waitFor();
  await page.getByRole('button', { name: 'View calendar' }).last().click();
  assert.equal(await page.locator('.activity-mini-days i').count(),1);
  await page.getByRole('button', { name: new RegExp(`June ${past.getUTCFullYear()}, 1 answer`) }).click();
  const day = page.getByRole('button', { name: new RegExp(`15 June ${past.getUTCFullYear()}, 1 of 30 answers`) });
  await day.click();
  const weekdayRows = await page.locator(".activity-days > small").evaluateAll(labels => labels.map(label => label.getBoundingClientRect().top));
  assert.equal(weekdayRows.length,7);
  assert.equal(new Set(weekdayRows).size,1);
  await page.getByText('1 word practised', { exact: true }).click();
  await page.getByText('janela', { exact: true }).waitFor();
  for (const width of [320, 390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const view of ['Year','Lifetime','Month']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${view} overflow at ${width}`);
    }
  }
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Daily answer goal').fill('100');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await page.getByText('Practice preferences saved.').waitFor();
  await page.reload();
  assert.equal(await page.getByLabel('Daily answer goal').inputValue(), '100');
  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await page.getByRole('heading', { name: '99 answers to go' }).waitFor();
  await page.getByRole('link', { name: 'Full history' }).click();
  await page.getByRole('button', { name: 'Lifetime', exact: true }).click();
  await page.getByRole('button', { name: 'View calendar' }).last().click();
  assert.equal(await page.locator('.activity-mini-days i').count(),1);
  await page.getByRole('button', { name: new RegExp(`June ${past.getUTCFullYear()}, 1 answer`) }).click();
  await day.waitFor();
  assert.deepEqual(errors, []);
  console.log(`PASS lifetime history from ${date}, month and year drill-down, goal preservation, responsive layout and persisted goal`);
} finally { await browser.close(); }
