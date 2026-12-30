import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({executablePath:process.env.LUSOLEX_CHROME,headless:true,args:['--disable-background-networking','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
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
  await page.getByLabel('Extra listening practice').selectOption('both');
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
  // Playback is explicitly requested, even after a new exercise loads.
  await page.getByRole('button',{name:'Play sentence',exact:true}).waitFor();
  await page.waitForTimeout(600);
  assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.sentence-builder audio')].every(a=>a.paused)));
  assert.equal(await tiles.first().isEnabled(),false);
  await page.getByRole('button',{name:'Play sentence',exact:true}).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('.sentence-bank button')].every(b=>!b.disabled));
  const words=['nós','preparar','vamos','o','café','mais','tarde'];
  for(const word of words) await tiles.filter({hasText:new RegExp('^'+word+'$','i')}).click();
  const answer=page.getByRole('group',{name:'Your sentence'});
  const answerWords=()=>answer.locator('button').allTextContents();
  assert.deepEqual(await answerWords(),words);
  const target=answer.getByRole('button',{name:'preparar, select to move'});
  const source=answer.getByRole('button',{name:'vamos, select to move'});
  // Real touch drag, without a visible drag handle.
  const sourceBox=await source.boundingBox(), targetBox=await target.boundingBox();
  const cdp=await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:sourceBox.x+sourceBox.width/2,y:sourceBox.y+sourceBox.height/2}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:targetBox.x+4,y:targetBox.y+targetBox.height/2}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.deepEqual(await answerWords(),['nós','vamos','preparar','o','café','mais','tarde']);
  // Contextual controls only open for a selected word; the audio caption stays absent.
  const controls=page.getByRole('group',{name:'Selected word controls'});
  assert.equal(await page.locator('.sentence-audio-panel > small').count(),0);
  await controls.waitFor();
  await page.getByRole('button',{name:'Move selected word right'}).click();
  assert.deepEqual(await answerWords(),words);
  await page.getByRole('button',{name:'Move selected word left'}).click();
  assert.deepEqual(await answerWords(),['nós','vamos','preparar','o','café','mais','tarde']);
  await answer.getByRole('button',{name:'vamos, select to move'}).click();
  assert.equal(await controls.count(),0);
  await answer.getByRole('button',{name:'nós, select to move'}).click();
  assert.equal(await page.getByRole('button',{name:'Move selected word left'}).isEnabled(),false);
  await answer.getByRole('button',{name:'vamos, select to move'}).click();
  await page.getByRole('button',{name:'Return selected word to bank'}).click();
  assert.deepEqual(await answerWords(),['nós','preparar','o','café','mais','tarde']);
  assert.equal(await controls.count(),0);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  assert.deepEqual(await answerWords(),['nós','vamos','preparar','o','café','mais','tarde']);
  await page.getByRole('button',{name:'Redo',exact:true}).click();
  assert.deepEqual(await answerWords(),['nós','preparar','o','café','mais','tarde']);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await page.getByRole('button',{name:'Clear all',exact:true}).click();
  assert.deepEqual(await answerWords(),[]);
  assert.equal(await page.getByRole('button',{name:'Redo',exact:true}).isEnabled(),false);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  assert.deepEqual(await answerWords(),['nós','vamos','preparar','o','café','mais','tarde']);
  await answer.getByRole('button',{name:'vamos, select to move'}).press('ArrowRight');
  assert.deepEqual(await answerWords(),words);
  await answer.getByRole('button',{name:'vamos, select to move'}).press('ArrowLeft');
  assert.deepEqual(await answerWords(),['nós','vamos','preparar','o','café','mais','tarde']);
  for(const width of [320,390,820]){
    await page.setViewportSize({width,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
  }
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await page.getByRole('heading',{name:'Build what you hear'}).waitFor();
  assert.deepEqual(await answerWords(),['nós','vamos','preparar','o','café','mais','tarde']);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  assert.deepEqual(await answerWords(),words);
  await page.getByRole('button',{name:'Redo',exact:true}).click();
  assert.deepEqual(await answerWords(),['nós','vamos','preparar','o','café','mais','tarde']);
  await page.getByRole('button',{name:'Play sentence',exact:true}).click();
  await page.getByRole('button',{name:'Check answer',exact:true}).click();
  await page.getByRole('dialog',{name:'Sentence goal reached!'}).waitFor();
  await page.getByRole('button',{name:'Keep going'}).click();
  await page.getByText('We’re going to make coffee later.',{exact:true}).waitFor();
  await page.getByRole('heading',{name:'We’re going to make coffee later.',exact:true}).waitFor();
  assert.equal(await page.locator('.sentence-builder .speech-timeline,.sentence-builder .timed-words').count(),0);
  await page.getByRole('button',{name:/Speak along/}).click();
  await page.getByRole('heading',{name:'Speak along',exact:true}).waitFor();
  await page.getByRole('button',{name:'Listen',exact:true}).click();
  await page.getByRole('button',{name:'Record yourself'}).click();
  await page.getByRole('button',{name:'Stop recording'}).click();
  await page.getByRole('button',{name:'Hear yourself'}).waitFor();
  await page.getByRole('button',{name:'Check words on device'}).waitFor();
  assert.equal(await page.getByRole('button',{name:/Deep Dive/}).count(),0);
  await page.getByRole('button',{name:'Next sentence'}).click();
  await page.getByRole('button',{name:'Skip',exact:true}).waitFor();
  assert.equal(await tiles.filter({hasText:/^café$/i}).count(),0);
  // The guest starter may add other candidates; skip them until the queue is exhausted.
  for(let n=0;n<100;n++){
    await page.getByRole('button',{name:/^(Skip|Revisit skipped sentences)$/}).waitFor();
    if(await page.getByRole('button',{name:'Revisit skipped sentences'}).isVisible())break;
    await page.getByRole('button',{name:'Skip',exact:true}).click();
  }
  await page.getByRole('button',{name:'Revisit skipped sentences'}).click();
  await page.getByRole('button',{name:'Skip',exact:true}).waitFor();
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),undefined,{timeout:30000});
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
  await page.getByRole('button',{name:'Check answer',exact:true}).click();
  await page.getByRole('button',{name:'Next sentence'}).click();
  await page.getByRole('heading',{name:/^(All caught up|Build what you hear)$/}).waitFor();
  assert.equal(await page.getByText('2 / 1 today').count(),1);
  for(const width of [320,390,820,1180]) {
    await page.setViewportSize({width,height:844});
    for(const colorScheme of ['light','dark']) {
      await page.emulateMedia({colorScheme});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
    }
  }
  assert.deepEqual(errors,[]);
  console.log('PASS contextual editing, clear/undo/redo, touch and keyboard moves, persisted answer/history, manual audio, meaning reveal, speak along, offline resume and scheduling');
} finally { await browser.close(); }
