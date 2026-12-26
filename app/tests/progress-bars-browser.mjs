import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({executablePath:process.env.LUSOLEX_CHROME,headless:true});
try {
  for (const [width,colorScheme] of [[320,'light'],[820,'dark']]) {
    const context = await browser.newContext({viewport:{width,height:900},isMobile:true,hasTouch:true,colorScheme});
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),page.url());
    const navigate = name => page.getByRole('link',{name,exact:true}).click();
    const button = name => page.getByRole('button',{name,exact:true}).click();
    const value = async n => page.waitForFunction(n => document.querySelector('[aria-label="Today · New words"]')?.getAttribute('aria-valuenow') === String(n),n);
    await page.goto(process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4174/');
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await value(0);
    await fits();
    if (width === 820) {
      await navigate('Settings');
      await page.getByLabel('New words per day').fill('2');
      await page.getByLabel('Daily answer goal').fill('1');
      await button('Save preferences');
      await page.getByText('Practice preferences saved.').waitFor();
      await navigate('Today');
    }
    await button('Learn new words');
    for (const n of [1,2]) {
      await button('Continue');
      await value(n);
    }
    if (width === 820) {
      await page.getByRole('dialog',{name:'New word goal reached!'}).waitFor();
      await button('Keep going');
      await button('Reveal answer');
      await button('Continue');
      await page.getByRole('dialog',{name:'Daily goal achieved!'}).waitFor();
      await button('Keep going');
      await page.getByRole('dialog',{name:'Two goals complete!'}).waitFor();
      await button('Keep going');
    }
    await fits();
    await navigate('Today');
    await page.locator('.ll-toggle').click();
    assert.equal(await page.locator('.ll-detail li').count(),2);
    await button('Unseen · 6');
    assert.equal(await page.locator('.ll-detail li').count(),6);
    await fits();
    if (process.env.LUSOLEX_SCREEN) await page.screenshot({path:process.env.LUSOLEX_SCREEN + width + '.png'});
    await navigate('Library');
    await page.locator('.organized-collection .ll-toggle').click();
    assert.equal(await page.locator('.ll-detail li').count(),2);
    await fits();
    await navigate('Progress');
    await button('My collections');
    await page.locator('.ll-vocabulary').getByText('2 of 8 studied').waitFor();
    await button('Milestones');
    await page.getByText('98 to go',{exact:true}).waitFor();
    await fits();
    await context.setOffline(true);
    await page.reload();
    await navigate('Today');
    await value(2);
    assert.equal(await page.locator('.achievement-screen[open]').count(),0);
    assert.deepEqual(errors,[]);
    await context.close();
    console.log('PASS',width,colorScheme,'daily, quarter, collection lists, lifetime and offline reload');
  }
} finally { await browser.close(); }
