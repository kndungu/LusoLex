import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const hits=[];
let broken=false;
const server=createServer(async(req,res)=>{
  try{
    const file=req.url.split('?')[0].replace(/^\/LusoLex\//,'')||'index.html';
    if(file.includes('..'))throw Error();
    const data=await readFile('dist/'+file);
    hits.push([file,data.length]);
    if(broken && file.endsWith('.mp3')){res.writeHead(503).end();return;}
    res.setHeader('content-type',({js:'application/javascript',html:'text/html',css:'text/css',json:'application/json',mp3:'audio/mpeg',webp:'image/webp',svg:'image/svg+xml'})[file.split('.').pop()]||'application/octet-stream');
    res.end(data);
  }catch{res.writeHead(404).end();}
}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.LUSOLEX_CHROME, args:['--disable-background-networking']});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const url='http://127.0.0.1:'+server.address().port+'/LusoLex/';
  const go=view=>page.goto(url+'#'+view);
  const button=name=>page.getByRole('button',{name});
  await go('today');
  await page.getByText('Portuguese Foundations',{exact:true}).first().waitFor();
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await page.waitForTimeout(3000);
  const media=hits.filter(([file])=>file.startsWith('shared-media/'));
  assert.ok(media.length>0 && media.length<105 && media.every(([file])=>!file.endsWith('.json')));
  console.log('Starter media',media.length,'requests',media.reduce((sum,[,n])=>sum+n,0),'bytes');
  await go('practice');
  await button('Play sentence').first().waitFor();
  await go('listen');
  const listen=page.locator('.course-listen');
  await listen.getByRole('button',{name:'Play sentence'}).click();
  await page.waitForFunction(()=>document.querySelector('.course-listen audio')?.currentTime>0);
  await listen.getByRole('button',{name:'Next'}).click();
  await go('library');
  broken=true;
  await button(/O Mundo.*Install/).click();
  await button(/O Mundo.*Install/).waitFor();
  assert.equal(await button(/O Mundo.*Browse vocabulary/).count(),0);
  broken=false;
  for(const name of ['O Mundo','Marcha','Cidade de Deus']){
    await button(new RegExp(name+'.*Install')).click();
    await button(new RegExp(name+'.*Browse vocabulary')).waitFor();
  }
  await page.context().setOffline(true);
  await page.reload();
  await button(/Cidade de Deus.*Browse vocabulary/).waitFor();
  await go('listen');
  await listen.locator('select').selectOption('public-foundations');
  await listen.getByText('2 / 30',{exact:true}).waitFor();
  await listen.locator('select').selectOption('public-mundo');
  await listen.getByRole('button',{name:'Play sentence'}).click();
  await page.waitForFunction(()=>document.querySelector('.course-listen audio')?.currentTime>0);
  await go('today');
  await button(/^Learn new words$/).click();
  await page.waitForURL(/#study/);
  await page.reload();
  await page.waitForURL(/#study/);
  await go('library');
  await button('Create a pack').click();
  await page.getByLabel('Pack title (optional)').fill('My local recording');
  await page.getByLabel('Portuguese source text').fill('Água, casa, rua, escola.');
  await button('Import automatically').click();
  await page.getByRole('region',{name:'Pack ready'}).getByText(/4 ready to study/).waitFor();
  await button('Play song').click();
  await page.locator('.listen-setup input[type=file]').setInputFiles({
    name:'local.mp3',mimeType:'audio/mpeg',buffer:await readFile('dist/'+media.find(([f])=>f.endsWith('.mp3'))[0])
  });
  await page.locator('audio[src^="blob:"]').first().waitFor({state:'attached'});
  await page.reload();
  await page.locator('audio[src^="blob:"]').first().waitFor({state:'attached'});
  assert.equal(await button('Find on YouTube').count(),0);
  console.log('PASS offline personal pack creation, matching and attached audio after reload');
  assert.deepEqual(errors,[]);
  console.log('PASS guest practice, playback, retry, three installations, offline reload, Listen resume and study');
} finally {await browser?.close();server.close();}

