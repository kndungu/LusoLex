import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const browser=await chromium.launch({executablePath:process.env.LUSOLEX_CHROME,headless:true,args:['--disable-background-networking']});
try {
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4188/LusoLex/');
  await page.getByRole('link',{name:'Settings',exact:true}).click();
  await page.getByLabel('Select a collection pack').setInputFiles('../private/packs/Vitoria-Anthem-study-audio-1.0.0.json');
  await page.getByText('Private European Portuguese study audio is available offline.',{exact:true}).waitFor();
  const id='cdd-br-tail-alto-ade60c40e3';
  const main='O vizinho fala muito alto.';
  const catalog=JSON.parse(await readFile('../media/pronunciations.json','utf8')).recordings;
  const primary=catalog.find(row=>row.sense===id && row.text===main && row.role==='primary');
  const alternative=catalog.find(row=>row.sense===id && row.text===main && row.role==='alternate');
  assert.ok(primary && alternative);
  const at=new Date().toISOString();
  const sentenceReviews={};
  for (const row of catalog.filter(r=>r.sense===id && r.kind==='example' && r.text!==main)) {
    const sentenceId=createHash('sha256').update('pt-PT|'+row.text.slice(0,-1).toLocaleLowerCase('pt')).digest('hex');
    sentenceReviews[randomUUID()]={sentenceId,at,retention:.9,rating:3};
  }
  const backup={format:'lusolex-backup',version:3,exportedAt:at,settings:{dailyNew:10,retention:.9,timezone:'Europe/Lisbon',spoilers:false,sentenceReviews},releases:[],reviews:[],introductions:[{entryId:id,introducedAt:at}],seeds:[]};
  await page.getByLabel('Select a backup').setInputFiles({name:'premium.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await page.getByRole('button',{name:'Merge backup'}).click();
  await page.getByText('Backup merged. No additional review events.',{exact:true}).waitFor();
  await page.getByRole('link',{name:'Practice',exact:true}).click();
  await page.getByRole('heading',{name:'Build what you hear'}).waitFor();
  const audio=page.locator('.sentence-builder audio');
  await audio.waitFor({state:'attached'});
  await page.getByRole('button',{name:'Play sentence'}).click();
  async function digest() {
    return audio.evaluate(async e=>{
      const bytes=await (await fetch(e.src)).arrayBuffer();
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
    });
  }
  await page.waitForFunction(()=>document.querySelector('.sentence-builder audio')?.currentTime>0);
  assert.equal(await digest(),primary.sha256);
  const bank=page.getByRole('group',{name:'Word bank'});
  for (const word of main.slice(0,-1).toLocaleLowerCase('pt').split(' ')) await bank.getByRole('button',{name:word,exact:true}).click();
  await page.getByRole('button',{name:'Check',exact:true}).click();
  await page.getByRole('button',{name:'Change speaker · Reference'}).click();
  await page.getByRole('button',{name:/Change speaker · Wavenet-F/}).waitFor();
  await page.getByRole('button',{name:'Play sentence'}).click();
  await page.waitForFunction(()=>document.querySelector('.sentence-builder audio')?.currentTime>0);
  assert.equal(await digest(),alternative.sha256);
  await page.getByRole('link',{name:'Progress',exact:true}).click();
  await page.getByText('Audio coverage',{exact:true}).click();
  await page.getByText('Shared Google audio production',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS premium primary, alternate audio checksum, and coverage dashboard');
} finally { await browser.close(); }
