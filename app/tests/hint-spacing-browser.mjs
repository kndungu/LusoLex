import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
const browser=await chromium.launch({executablePath:process.env.LUSOLEX_CHROME,headless:true});
try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(10000);
  await page.addInitScript(()=>Object.defineProperty(window.speechSynthesis,'getVoices',{value:()=>[]}));
  await page.goto(process.env.LUSOLEX_PREVIEW_URL);
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.getByRole('link',{name:'Settings',exact:true}).click();
  const at=new Date(Date.now()-86400000*2).toISOString();
  const sessionId=randomUUID();
  const snapshot={format:'lusolex-backup',version:3,exportedAt:at,settings:{dailyNew:10,retention:.9,timezone:'Europe/Lisbon',spoilers:false},releases:[],introductions:[{entryId:'demo-janela',introducedAt:at}],seeds:[],reviews:[{id:sessionId+':0',sessionId,entryId:'demo-janela',skill:'meaning',answer:'incorrect',result:'incorrect',rating:1,retention:.9,at}]};
  await page.getByLabel('Select a backup').setInputFiles({name:'hint.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(snapshot))});
  await button('Merge backup').click();
  await page.getByText('Restored 1 review event.',{exact:true}).waitFor();
  await page.getByRole('link',{name:'Today',exact:true}).click();
  await button('Review a round').click();
  await page.getByRole('textbox',{name:'Your answer'}).fill('completely wrong');
  await button('Check answer').click();
  await page.locator('.feedback.incorrect').waitFor();
  await page.locator('.answer-hint').waitFor();
  for (const width of [320,390,768,1360]){
    await page.setViewportSize({width,height:844});
    const result=await page.evaluate(()=>{
      const feedback=document.querySelector('.feedback.incorrect').getBoundingClientRect();
      const hint=document.querySelector('.answer-hint').getBoundingClientRect();
      const next=document.querySelector('.study-check').getBoundingClientRect();
      return {difference:Math.abs(feedback.left-hint.left)+Math.abs(feedback.right-hint.right),above:hint.top-feedback.bottom,below:next.top-hint.bottom,overflow:document.documentElement.scrollWidth>innerWidth};
    });
    assert.ok(result.difference<1,JSON.stringify(result));
    assert.ok(result.above>=8 && result.below>=12,JSON.stringify(result));
    assert.ok(!result.overflow,JSON.stringify(result));
  }
  console.log('PASS incorrect-answer hint uses aligned margins and spacing at 320, 390, 768 and 1360px');
} finally { await browser.close(); }
