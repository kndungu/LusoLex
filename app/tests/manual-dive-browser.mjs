import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';

const browser = await chromium.launch({executablePath:process.env.LUSOLEX_CHROME, headless:true});
try {
  const page = await browser.newPage({viewport:{width:320,height:780}});
  page.setDefaultTimeout(7500);
  const button = name => page.getByRole('button',{name,exact:true});
  const go = name => page.getByRole('link',{name,exact:true}).click();
  await page.goto(process.env.LUSOLEX_PREVIEW_URL);
  await go('Settings');
  const at = new Date(Date.now()-86400000).toISOString();
  const reviews = ['janela','chuva','cedo','xicara','onibus','mercado'].map((word,i) => {
    const sessionId=randomUUID();
    return {id:sessionId+':0',sessionId,entryId:'demo-'+word,skill:'meaning',at,
      answer:i===5?'':'manual-v2',result:'correct',rating:2,retention:.9,assisted:true,tuition:'start'};
  });
  const backup={format:'lusolex-backup',version:3,exportedAt:at,settings:{dailyNew:10,retention:.9,timezone:'Europe/Lisbon',spoilers:false},releases:[],reviews,introductions:[],seeds:[]};
  await page.getByLabel('Select a backup').setInputFiles({name:'queue.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await button('Merge backup').click();
  await go('Today');
  await page.getByText('Start here · Deep Dive · 5').waitFor();
  await button('Learn new words').click();
  await button('Continue anyway').click();
  assert.equal(await button('In Deep Dive · Undo').count(),0);
  assert.equal(await button('Add to Deep Dive').count(),0);
  await go('Today');
  await go('Practice');
  await page.getByRole('heading',{name:'Practice',exact:true}).waitFor();
  await go('Today');
  await button('Continue Deep Dive').click();
  await page.getByRole('heading',{name:/Let’s work on/}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await go('Progress');
  await button('Deep Dive').click();
  assert.equal(await button('Remove').count(),5);
  await button('Remove').first().click();
  await go('Today');
  await page.getByText('One more word for a full set').waitFor();
  await go('Progress');
  await button('Deep Dive').click();
  for (const remaining of [3,2]) {
    await button('Remove').last().click();
    await page.waitForFunction(n => document.querySelectorAll('.tuition-row').length === n,remaining);
  }
  await button('Start Deep Dive · 2 words').click();
  const translations = {janela:'window',chuva:'rain',cedo:'early','xícara':'cup','ônibus':'bus'};
  const words = [];
  const submit = async (answer,action) => {
    const radio = page.getByRole('radio',{name:answer,exact:true});
    if (await radio.count()) await radio.check();
    else await page.getByLabel('Your answer').fill(answer);
    await button(action).click();
  };
  for (let i=0; i<2; i++) {
    const title = await page.getByRole('heading',{name:/Let’s work on/}).innerText();
    const word = title.split(' ').at(-1);
    words.push(word);
    await button('Understand this word').click();
    await button('Start guided practice').click();
    await page.getByRole('heading',{name:'Try with guidance'}).or(page.locator('.tuition-card form')).first().waitFor();
    await submit(translations[word],'Continue');
    await page.getByRole('heading',{name:'Try another clue'}).waitFor();
    await submit(word,'Continue');
  }
  assert.notEqual(words[0],words[1]);
  for (const [heading,action,english] of [['Recall from memory','Check answer',true],['Make a connection','Continue',false],['Confirm your recall','Check answer',false]]) {
    for (const word of words) {
      await page.getByRole('heading',{name:heading}).waitFor();
      const card = page.locator('.tuition-card');
      const old = await card.elementHandle();
      await submit(english ? translations[word] : word,action);
      await old.waitForElementState('hidden');
    }
  }
  await page.getByText('2 of 2 words strengthened').waitFor();
  console.log('PASS mixed two-word graduation');
  console.log('PASS legacy reset, five-word suggestion, override, undo, removal and mobile layout');
} finally { await browser.close(); }
