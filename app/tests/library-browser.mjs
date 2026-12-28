import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.LUSOLEX_CHROME,headless:true});
try {
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(process.env.LUSOLEX_PREVIEW_URL+'#library');
  await page.getByLabel('Search words').waitFor();
  assert.equal(await page.locator('.word-row').count(),0);
  for(const width of [320,390,768,1024,1280]){
    await page.setViewportSize({width,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width);
    assert.equal(await page.getByRole('link',{name:'Settings',exact:true}).count(),1);
    if(process.env.LUSOLEX_SCREENSHOTS) await page.screenshot({path:process.env.LUSOLEX_SCREENSHOTS+'/shelf'+width+'.png'});
  }
  await page.getByLabel('Search words').fill('janela');
  await page.locator('.word-row').first().waitFor();
  await page.getByRole('button',{name:'Hide words'}).click();
  assert.equal(await page.locator('.word-row').count(),0);
  await page.getByRole('button',{name:'Browse words'}).click();
  await page.locator('.word-row').first().waitFor();
  await page.getByRole('link',{name:'Listen',exact:true}).click();
  await page.getByRole('link',{name:'Try Listen'}).click();
  await page.locator('.now-playing').waitFor();
  await page.locator('.now-playing a[href="#listen"]').click();
  await page.getByRole('heading',{name:'Your recordings'}).waitFor();
  console.log('PASS Library, on-demand vocabulary, Listen and demo return');
} finally { await browser.close(); }
