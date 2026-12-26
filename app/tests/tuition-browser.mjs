import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {chromium, webkit} from 'playwright';
const browser = process.env.LUSOLEX_BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({executablePath:process.env.LUSOLEX_CHROME,headless:true,args:['--disable-background-networking']});
try {
  const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4174/');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.getByRole('link',{name:'Settings',exact:true}).click();
  const now = new Date(), old = new Date(now.getTime()-9*86400000).toISOString();
  const reviews = [10,9].map(days=>{const sessionId=randomUUID();return {id:sessionId+':0',sessionId,entryId:'demo-janela',skill:'meaning',at:new Date(now.getTime()-days*86400000).toISOString(),answer:'door',result:'incorrect',rating:1,retention:.9};});
  const backup={format:'lusolex-backup',version:3,exportedAt:now.toISOString(),settings:{dailyNew:10,retention:.9,timezone:'Europe/Lisbon',spoilers:false},releases:[],reviews,introductions:[{entryId:'demo-janela',introducedAt:old},{entryId:'demo-chuva',introducedAt:new Date(now.getTime()-86400000).toISOString()}],seeds:[]};
  await page.getByLabel('Select a backup').setInputFiles({name:'tuition.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await page.getByRole('button',{name:'Merge backup'}).click();
  await page.getByRole('link',{name:'Today',exact:true}).click();
  await page.getByRole('button',{name:'Review a round'}).click();
  await page.getByRole('heading',{name:'Recall the meaning'}).waitFor();
  await page.getByText('janela',{exact:true}).waitFor();
  await page.getByLabel('Your answer').fill('door');
  await page.getByRole('button',{name:'Check answer'}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Today',exact:true}).click();
  await page.getByRole('button',{name:'Learn new words'}).click();
  await page.getByText('Learn',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Today',exact:true}).click();
  await page.getByRole('button',{name:'Continue Deep Dive'}).click();
  await page.getByRole('heading',{name:'Let’s work on janela'}).waitFor();
  const step = async number => {
    await page.getByText(`Step ${number} of 5`,{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  };
  await step(1);
  await page.getByRole('button',{name:'Understand this word'}).click();
  await step(2);
  const hint = await page.locator('.tuition-hint p').innerText();
  await page.getByRole('button',{name:'Try a different hint'}).click();
  assert.notEqual(await page.locator('.tuition-hint p').innerText(),hint);
  if(process.env.LUSOLEX_SCREENSHOT_DIR) await page.screenshot({path:join(process.env.LUSOLEX_SCREENSHOT_DIR,'deep-dive-mobile.png'),fullPage:true});
  for (const viewport of [{width:320,height:680},{width:820,height:1180},{width:1180,height:820},{width:1440,height:900},{width:390,height:844}]) {
    await page.setViewportSize(viewport);
    for(const colorScheme of ['light','dark']) {
      await page.emulateMedia({colorScheme});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
      const card=await page.locator('.tuition-card').boundingBox();
      const content=await page.locator('.tuition-content').boundingBox();
      assert.ok(content.x>=card.x && content.x+content.width<=card.x+card.width+1);
    }
  }
  const guided = async () => {
    await page.getByRole('button',{name:'Start guided practice'}).click();
    await step(3);
    await page.getByRole('radio',{name:'window',exact:true}).check();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('heading',{name:'Try another clue'}).waitFor();
    await page.getByLabel('Your answer').fill('janela');
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('heading',{name:'Recall from memory'}).waitFor();
    await step(4);
  };
  await guided();
  if (process.env.LUSOLEX_ONLINE_RESUME !== 'true') await context.setOffline(true);
  await page.reload();
  await page.getByRole('heading',{name:'Recall from memory'}).waitFor();
  await page.getByLabel('Your answer').fill('door');
  await page.getByRole('button',{name:'Check answer'}).click();
  await page.getByRole('heading',{name:'Understand the difference'}).waitFor();
  await page.getByText('Let’s try a different approach',{exact:true}).waitFor();
  await guided();
  await page.getByLabel('Your answer').fill('window');
  await page.getByRole('button',{name:'Check answer'}).click();
  await page.getByRole('heading',{name:'Make a connection'}).waitFor();
  await page.getByLabel('Your answer').fill('janela');
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await step(5);
  await page.getByLabel('Your answer').fill('window');
  await page.getByRole('button',{name:'Check answer'}).click();
  await page.getByRole('heading',{name:'Lesson complete'}).waitFor();
  await page.getByText(/Your next independent check is on/).waitFor();
  await page.getByRole('button',{name:'Resume practice'}).click();
  await page.getByRole('button',{name:'Resume reviews'}).click();
  await page.getByText('2 of', {exact:false}).first().waitFor();
  await page.getByRole('link',{name:'Progress',exact:true}).click();
  await page.getByText(/Check due/).first().waitFor();
  assert.deepEqual(errors,[]);
  console.log(`PASS independent learning and tuition routes, ${process.env.LUSOLEX_ONLINE_RESUME === 'true' ? 'online' : 'offline'} resume, retry, independent recall, saved review cursor and delayed check`);
} finally {await browser.close();}
