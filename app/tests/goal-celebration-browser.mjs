import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser = await chromium.launch({executablePath:process.env.LUSOLEX_CHROME,headless:true,args:['--disable-background-networking']});
try {
  for (const reducedMotion of ['no-preference','reduce']) {
    const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion});
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4174/');
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.getByRole('link',{name:'Settings',exact:true}).click();
    await page.getByLabel('Daily answer goal').fill('1');
    await page.getByRole('button',{name:'Save preferences'}).click();
    await page.getByText('Practice preferences saved.').waitFor();
    assert.equal(await page.getByText('Daily goal achieved!',{exact:true}).count(),0);
    const now = new Date(), old = new Date(now.getTime()-86400000).toISOString();
    const backup={format:'lusolex-backup',version:3,exportedAt:now.toISOString(),settings:{dailyNew:10,retention:.9,timezone:'Europe/Lisbon',spoilers:false},releases:[],reviews:[],introductions:[{entryId:'demo-janela',introducedAt:old},{entryId:'demo-chuva',introducedAt:old}],seeds:[]};
    await page.getByLabel('Select a backup').setInputFiles({name:'activity.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
    await page.getByRole('button',{name:'Merge backup'}).click();
    await page.getByRole('link',{name:'Today',exact:true}).click();
    await page.getByRole('button',{name:'Start today’s practice'}).click();
    await page.getByRole('button',{name:'Reveal answer'}).click();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    const message = page.getByText('Daily goal achieved!',{exact:true});
    await message.waitFor();
    assert.equal(await page.locator('.goal-confetti').evaluate(el=>getComputedStyle(el).display==='none'),reducedMotion==='reduce');
    assert.equal(await page.locator('.goal-celebration-live').evaluate(el=>getComputedStyle(el).pointerEvents),'none');
    // Another answer while the banner is visible must not restart it.
    await page.getByRole('button',{name:'Reveal answer'}).click();
    const advance = page.getByRole('button',{name:/^(Continue|Finish session)$/});
    await advance.click();
    await message.waitFor({state:'hidden',timeout:8000});
    await page.reload();
    await page.getByRole('link',{name:'Today',exact:true}).click();
    await page.getByRole('heading',{name:'Daily goal met',exact:true}).waitFor();
    assert.equal(await message.count(),0);
    assert.deepEqual(errors,[]);
    await context.close();
    console.log(`PASS goal crossing, no replay, nonblocking banner, ${reducedMotion}`);
  }
} finally { await browser.close(); }
