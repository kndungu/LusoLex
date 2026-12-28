import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: process.env.LUSOLEX_CHROME, headless: true });
try {
  for (const [width, height, colorScheme] of [
    [390, 844, 'light'],
    [1024, 768, 'dark'],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, colorScheme, serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.route('**/*', (route) =>
      route.request().url().startsWith(process.env.LUSOLEX_PREVIEW_URL) ? route.continue() : route.abort(),
    );
    page.setDefaultTimeout(7500);
    await page.goto(process.env.LUSOLEX_PREVIEW_URL + '#listen/demo');
    const button = (name) => page.getByRole('button', { name, exact: true });
    await button('Listen first').waitFor();
    if (process.env.LISTEN_SCREEN)
      await page.screenshot({ path: process.env.LISTEN_SCREEN + width + '.png', fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await page.locator('.lyric-english').count(), 0);
    await button('English').click();
    await page.getByText('It might rain late this afternoon.').waitFor();
    await button('Listen first').click();
    assert.equal(await page.locator('.lyric-english').count(), 0);
    await button('Replay line').click();
    await page.waitForFunction(() => {
      const a = document.querySelector('.listen-sample audio');
      return a.paused && a.currentTime >= 2.49;
    });
    await button('Reveal line').click();
    await button('chover').click();
    await page.getByText('to rain', { exact: true }).waitFor();
    await button('Next line').click();
    await page.waitForFunction(() => document.querySelector('.listen-sample audio').currentTime > 2.65);
    await button('Reveal line').click();
    await button('guarda-chuva').waitFor();
    await button('Follow').click();
    await button('Replay line 3').click();
    await page.locator('.listen-line.current').getByText('tranquila').waitFor();
    await button('tranquila').click();
    assert.equal(await page.locator('.listen-sample audio').evaluate((a) => a.paused), true);
    assert.deepEqual(errors, []);
    console.log('PASS local audio, pause, reveal, glossary, next line, seek', width, colorScheme);
    await page.close();
  }
} finally {
  await browser.close();
}
