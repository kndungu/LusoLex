import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const url = process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4173/';
const screenshots = process.env.LUSOLEX_SCREENSHOTS;
const browser = await chromium.launch({
  executablePath: process.env.LUSOLEX_CHROME || undefined,
  headless: true,
  args: ['--disable-background-networking'],
});
try {
  const desktop = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  // An installed system voice varies by host. The fixture checks the text-only fallback.
  await desktop.addInitScript(() => {
    Object.defineProperty(window.speechSynthesis, 'getVoices', { value: () => [] });
  });
  const page = await desktop.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url);
  await page.getByRole('heading', { name: 'Today', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Learn new words' }).waitFor();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 15_000 });
  const newWords = page.getByRole('button', { name: /^New words/ });
  await newWords.press('Enter');
  const newPreview = page.getByRole('region', { name: 'New word preview' });
  await newPreview.getByText('janela', { exact: true }).waitFor();
  await newPreview.getByText('A janela está aberta.', { exact: false }).waitFor();
  assert.equal(await newWords.getAttribute('aria-expanded'), 'true');
  await page.getByRole('button', { name: /^Due for review/ }).click();
  await page.getByText('No reviews due across your downloaded packs.', { exact: true }).waitFor();
  assert.equal(await newWords.getAttribute('aria-expanded'), 'false');
  assert.ok(!page.url().includes('#study'));
  if (screenshots) {
    await mkdir(screenshots, { recursive: true });
    await page.screenshot({ path: resolve(screenshots, 'desktop.png') });
  }

  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search words' }).fill('onibus');
  await page.getByRole('button', { name: /ônibus/ }).click();
  await page.getByRole('button', { name: 'European Portuguese' }).click();
  await page.getByRole('heading', { name: 'autocarro' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({state:'hidden'});

  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await page.getByRole('button', { name: 'Learn new words' }).click();
  await page.getByRole('heading', { name: 'janela' }).waitFor();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('heading', { name: 'chuva' }).waitFor();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('heading', { name: 'cedo' }).waitFor();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('textbox', { name: 'Your answer' }).fill('window');
  await page.getByRole('button', { name: 'Check answer' }).click();
  await page.getByText('Correct', { exact: true }).waitFor();

  await desktop.setOffline(true);
  await page.reload();
  await page.getByText('Correct', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('heading', { name: 'Recall the meaning' }).waitFor();
  await page.getByRole('link', { name: 'Progress', exact: true }).click();
  await page.getByRole('button',{name:'Packs',exact:true}).click();
  const activePack = page.locator('.progress-active');
  await activePack.getByRole('button', { name: 'Resume lesson' }).waitFor();
  await page.getByRole('button',{name:'Skills',exact:true}).click();
  await page.getByRole('button', { name: /Meanings started/ }).click();
  await page.getByRole('region', { name: 'Started meanings' }).getByText('janela', { exact: true }).waitFor();
  await page.getByText(/Accuracy by skill/).click();
  await page.getByText('100%', { exact: true }).waitFor();

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByText('Backup and restore',{exact:true}).click();
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const download = await downloadEvent;
  const backupPath = await download.path();
  const contents = JSON.parse(await readFile(backupPath, 'utf8'));
  assert.equal(contents.reviews.length, 1);
  assert.equal(contents.introductions.length, 3);
  await page.getByRole('button', { name: 'End session in Everyday Portuguese' }).click();
  await page.getByRole('button', { name: 'End session', exact: true }).click();
  await page.getByText('Session ended.', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await page.getByRole('button', { name: /^Due for review/ }).click();
  const reviews = page.getByRole('region', { name: 'Review preview' });
  await reviews.getByText('chuva', { exact: true }).waitFor();
  await reviews.getByText('cedo', { exact: true }).waitFor();
  assert.equal(await reviews.getByRole('listitem').count(), 2);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Select a backup').setInputFiles(backupPath);
  await page.getByRole('heading', { name: 'Backup contents' }).waitFor();
  await page.getByRole('button', { name: 'Merge backup' }).click();
  await page.getByText('Backup merged. No additional review events.', { exact: true }).waitFor();

  const fixture = process.env.LUSOLEX_TEST_BUNDLE;
  if (fixture) {
    await page.getByLabel('Select a collection pack').setInputFiles(fixture);
    await page.getByText('QA snapshot is available offline.', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await page.getByRole('button', {name:'Browse words'}).click();
    await page.getByRole('button', { name: /café/ }).click();
    const word = page.getByRole('button', { name: 'Word', exact: true });
    const controls = word.locator('xpath=..');
    await word.click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll('audio')).some((audio) => audio.ended));
    await controls.getByRole('button', { name: 'Slow playback' }).click();
    await word.click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll('audio'))
      .some((audio) => audio.ended && audio.playbackRate === 0.8));
    console.log('PASS authoring bundle import, MP3 playback, and slow replay in offline Chrome');
  }

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const small = await mobile.newPage();
  small.on('pageerror', (error) => errors.push(error.message));
  await small.goto(url);
  await small.getByRole('button', { name: 'Learn new words' }).waitFor();
  await small.getByRole('button', { name: /^New words/ }).tap();
  await small.getByRole('region', { name: 'New word preview' }).getByText('janela', { exact: true }).waitFor();
  assert.ok(await small.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (screenshots) await small.screenshot({ path: resolve(screenshots, 'mobile.png') });
  await small.getByRole('link', { name: 'Library', exact: true }).click();
  await small.getByRole('button', {name:'Browse words'}).click();
  await small.getByRole('button', { name: /janela/ }).click();
  await small.getByRole('heading', { name: 'janela' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS desktop study, dialect comparison, interrupted offline session, review accuracy, export/merge, mobile layout');
} finally {
  await browser.close();
}
