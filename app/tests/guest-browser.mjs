import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const hits=[];
let broken=false;
let edition='';
const catalog=JSON.parse(await readFile('dist/courses/catalog.json','utf8'));
const mundo=catalog.courses.find(c=>c.id==='public-mundo');
const server=createServer(async(req,res)=>{
  try{
    const file=req.url.split('?')[0].replace(/^\/LusoLex\//,'')||'index.html';
    if(file.includes('..'))throw Error();
    let data=await readFile('dist/'+file);
    if(edition && file==='courses/catalog.json'){
      const changed={...mundo,version:'1.0.'+(Number(mundo.version.split('.')[2])+1),title:'Updated Mundo'};
      data=Buffer.from(JSON.stringify({...catalog,courses:catalog.courses.map(c=>c.id===mundo.id?changed:c)}));
    }
    if(edition==='broken' && file==='courses/'+mundo.sha256+'.json') data=Buffer.from('[]');
    hits.push([file,data.length]);
    if(broken && file.endsWith('.mp3')){res.writeHead(503).end();return;}
    res.setHeader('content-type',({js:'application/javascript',html:'text/html',css:'text/css',json:'application/json',mp3:'audio/mpeg',webp:'image/webp',svg:'image/svg+xml'})[file.split('.').pop()]||'application/octet-stream');
    res.end(data);
  }catch{res.writeHead(404).end();}
}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
let browser;
try{
  browser=process.env.LUSOLEX_BROWSER==='webkit'?await webkit.launch():await chromium.launch({executablePath:process.env.LUSOLEX_CHROME, args:['--disable-background-networking']});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',e=>errors.push({message:e.message,url:page.url(),stack:e.stack?.slice(0,200)}));
  const url='http://127.0.0.1:'+server.address().port+'/LusoLex/';
  const go=view=>page.goto(url+'#'+view);
  const button=name=>page.getByRole('button',{name});
  await go('today');
  await page.getByText('Portuguese Foundations',{exact:true}).first().waitFor();
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  for(let n=0;n<100 && hits.filter(([f])=>f.startsWith('shared-media/')).length<85;n++) await page.waitForTimeout(100);
  const media=hits.filter(([file])=>file.startsWith('shared-media/'));
  assert.ok(media.length>0 && media.length<105 && media.every(([file])=>!file.endsWith('.json')));
  console.log('Starter media',media.length,'requests',media.reduce((sum,[,n])=>sum+n,0),'bytes');
  assert.ok(!hits.some(([f])=>/\.wasm$|\/(pdf[.-]|english-worker-|source-audio-worker-|worker\.min-)/.test(f)));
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
  for(const name of ['O Mundo','Marcha','Cidade de Deus','Vitória Anthem']){
    await button(new RegExp(name+'.*Install')).click();
    await button(new RegExp(name+'.*Browse vocabulary')).waitFor();
  }
  assert.ok(hits.some(([file])=>file==='courses/'+mundo.sha256+'.json'));
  edition='broken';
  await page.reload();
  await button(/Updated Mundo.*Update/).waitFor();
  await button(/O Mundo.*Browse vocabulary/).waitFor();
  edition='fixed';
  await page.reload();
  await button(/Updated Mundo.*Browse vocabulary/).waitFor();
  console.log('PASS content-only update, rejected corrupt edition and kept old course until retry');
  await go('settings');
  await page.getByText('Offline storage',{exact:true}).click();
  const packRow=page.locator('.download-pack').filter({hasText:'Marcha'});
  const before=await packRow.locator('progress').evaluate(el=>el.value);
  const title=page.locator('.download-pack').filter({hasText:'Updated Mundo'});
  const protectedCount=await title.locator('progress').evaluate(el=>el.value);
  await packRow.getByText('Clear downloads').click();
  await page.waitForFunction(count=>{
    const row=[...document.querySelectorAll('.download-pack')].find(el=>el.innerText.includes('Marcha'));
    return row?.querySelector('progress').value<count;
  },before);
  assert.equal(await title.locator('progress').evaluate(el=>el.value),protectedCount);
  assert.equal(await packRow.locator('select').inputValue(),'demand');
  await packRow.getByText('Download all').click();
  await packRow.getByText('Verify and repair').waitFor();
  const rows=JSON.parse(await readFile('dist/courses/'+mundo.sha256+'.json','utf8'));
  const hash=rows[0].recording;
  await page.evaluate(async hash=>{
    const cache=await caches.open('lusolex-media-v1-/LusoLex/');
    await cache.put('/LusoLex/shared-media/'+hash+'.mp3',new Response('damaged'));
  },hash);
  await title.getByText('Download all').click();
  await title.getByText('Verify and repair').waitFor();
  assert.ok(await page.evaluate(async hash=>{
    const cached=await (await caches.open('lusolex-media-v1-/LusoLex/')).match('/LusoLex/shared-media/'+hash+'.mp3');
    return (await cached.blob()).size>100;
  },hash));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  console.log('PASS mobile storage controls, protected shared files, download and corrupt file repair');
  await go('library');
  // WebKit's offline emulation can abort navigations before the service
  // worker sees them. Stop the local origin to test cached reloads directly.
  if(process.env.LUSOLEX_BROWSER==='webkit'){
    server.close();
    server.closeAllConnections();
  } else await page.context().setOffline(true);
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
  const started=await page.locator('.study-term').innerText();
  await page.reload();
  await page.waitForURL(/#study/);
  assert.equal(await page.locator('.study-term').innerText(),started);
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
  await page.locator('audio[src^="blob:"]').first().waitFor({state:'attached'}).catch(async error=>{
    console.error((await page.locator('body').innerText()).slice(-800),errors);throw error;
  });
  await page.reload();
  await page.locator('audio[src^="blob:"]').first().waitFor({state:'attached'});
  assert.equal(await button('Find on YouTube').count(),0);
  console.log('PASS offline personal pack creation, matching and attached audio after reload');
  assert.deepEqual(errors,[]);
  console.log('PASS guest practice, playback, retry, four installations, offline reload, Listen resume and study');
} finally {await browser?.close();server.close();}

