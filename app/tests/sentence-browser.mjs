import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({executablePath:process.env.LUSOLEX_CHROME,headless:true,args:['--disable-background-networking']});
try {
  const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror',error=>errors.push(error.message));
  await page.goto(process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4188/LusoLex/');
  await page.getByRole('link',{name:'Settings',exact:true}).click();
  await page.getByLabel('Select a collection pack').setInputFiles('../private/packs/Cidade-de-Deus-Full-Film-Preview-0.3.5.json');
  await page.getByText('Cidade de Deus (full-film preview) is available offline.',{exact:true}).waitFor();
  await page.getByLabel('Daily sentence goal').fill('1');
  await page.getByRole('button',{name:'Save preferences'}).click();
  await page.getByText('Practice preferences saved.').waitFor();
  const now=new Date().toISOString();
  const backup={format:'lusolex-backup',version:3,exportedAt:now,settings:{dailyNew:10,retention:.9,timezone:'Europe/Lisbon',spoilers:false},releases:[],reviews:[],introductions:[{entryId:'cdd-br-ir-future',introducedAt:now},{entryId:'cdd-br-ano',introducedAt:new Date(Date.now()-86400000).toISOString()}],seeds:[]};
  await page.getByLabel('Select a backup').setInputFiles({name:'practice.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await page.getByRole('button',{name:'Merge backup'}).click();
  await page.getByRole('link',{name:'Practice',exact:true}).click();
  await page.getByRole('heading',{name:'Build what you hear'}).waitFor();
  assert.equal(await page.getByRole('group',{name:'Practice scope'}).count(),0);
  const tiles=page.locator('.sentence-tray:not(.sentence-answer) button');
  await tiles.first().waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll('.sentence-tray:not(.sentence-answer) button')].every(b=>!b.disabled));
  const words=['nós','vamos','preparar','o','café','mais','tarde'];
  for(const word of words) await tiles.filter({hasText:new RegExp('^'+word+'$','i')}).click();
  await page.getByRole('button',{name:'Check',exact:true}).click();
  await page.getByRole('dialog',{name:'Sentence goal reached!'}).waitFor();
  await page.getByRole('button',{name:'Keep going'}).click();
  await page.getByText('We’re going to make coffee later.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Next sentence'}).click();
  await page.getByRole('button',{name:'Skip',exact:true}).waitFor();
  assert.equal(await tiles.filter({hasText:/^café$/i}).count(),0);
  await page.getByRole('button',{name:'Skip',exact:true}).click();
  await page.getByRole('button',{name:'Revisit skipped sentences'}).click();
  await page.getByRole('button',{name:'Skip',exact:true}).waitFor();
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button',{name:'Skip',exact:true}).waitFor();
  assert.equal(await tiles.filter({hasText:/^café$/i}).count(),0);
  await page.getByRole('link',{name:'Today',exact:true}).click();
  await page.getByRole('progressbar',{name:'Today · Sentences'}).waitFor();
  assert.equal(await page.getByRole('progressbar',{name:'Today · Sentences'}).getAttribute('aria-valuetext'),'1 of 1');
  await page.reload();
  await page.getByRole('progressbar',{name:'Today · Sentences'}).waitFor();
  assert.equal(await page.getByRole('progressbar',{name:'Today · Sentences'}).getAttribute('aria-valuetext'),'1 of 1');
  await page.getByRole('link',{name:'Practice',exact:true}).click();
  await page.getByRole('button',{name:'Play sentence'}).click();
  await page.getByRole('button',{name:'Show hint'}).click();
  const second = ['passei','um','ano','juntando','dinheiro','para','fazer','o','curso'];
  for (const word of second) await tiles.filter({hasText:new RegExp('^'+word+'$','i')}).click();
  await page.getByRole('button',{name:'Check',exact:true}).click();
  await page.getByRole('button',{name:'Next sentence'}).click();
  await page.getByRole('heading',{name:'All caught up'}).waitFor();
  await page.getByText(/Next review/).waitFor();
  assert.equal(await page.getByText('2 / 1 today').count(),1);
  for(const width of [320,390,820,1180]) {
    await page.setViewportSize({width,height:844});
    for(const colorScheme of ['light','dark']) {
      await page.emulateMedia({colorScheme});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
    }
  }
  assert.deepEqual(errors,[]);
  console.log('PASS automatic audio, continued practice past target, skip, offline resume, caught up and next due');
} finally { await browser.close(); }
