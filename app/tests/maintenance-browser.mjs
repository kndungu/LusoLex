import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const url = process.env.LUSOLEX_PREVIEW_URL;
const browser = await chromium.launch({executablePath:process.env.LUSOLEX_CHROME,headless:true,args:['--disable-background-networking']});
try {
  const context = await browser.newContext({viewport:{width:390,height:844}});
  const page = await context.newPage();
  await page.goto(url+'#settings');
  await page.getByText('Maintenance',{exact:true}).click();
  await page.getByRole('button',{name:'Refresh app',exact:true}).waitFor();
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),undefined,{timeout:15000});
  await page.evaluate(async ()=>{
    localStorage.setItem('lusolex.test-progress','keep');
    localStorage.setItem('other-app.test','keep');
    const cache=await caches.open('other-app-test-cache');
    await cache.put(location.origin+'/other-app',new Response('keep'));
  });
  const shell=await page.evaluate(async()=>{
    const names=await caches.keys();
    const cache=await caches.open(names.find(name=>name.startsWith('workbox-precache-')));
    return (await cache.keys()).map(request=>request.url);
  });
  assert.ok(shell.length<70);
  assert.ok(!shell.some(url=>url.includes('/shared-media/')));
  await page.getByRole('button',{name:'Refresh app',exact:true}).click();
  await page.getByRole('heading',{name:'Today',exact:true}).waitFor({timeout:15000});
  assert.equal(await page.evaluate(()=>localStorage.getItem('lusolex.test-progress')),'keep');
  await page.getByRole('link',{name:'Settings',exact:true}).click();
  await page.getByText('Maintenance',{exact:true}).click();
  await page.getByRole('button',{name:'Delete all device data',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Confirm deletion'}).isEnabled(),false);
  await page.getByRole('textbox',{name:'Confirmation'}).fill('DELETE DEVICE DATA');
  await page.getByRole('button',{name:'Confirm deletion'}).click();
  await page.getByRole('heading',{name:'Today',exact:true}).waitFor({timeout:20000});
  assert.equal(await page.evaluate(()=>localStorage.getItem('lusolex.test-progress')),null);
  assert.equal(await page.evaluate(()=>localStorage.getItem('other-app.test')),'keep');
  assert.ok(await page.evaluate(async()=>(await caches.keys()).includes('other-app-test-cache')));
  await page.goto(url+'media-today/maintenance.html');
  await page.getByRole('heading',{name:'Refresh LusoLex'}).waitFor();
  await context.close();
  const endpoint=process.env.LUSOLEX_TEST_SUPABASE_URL;
  const learner='11111111-1111-4111-8111-111111111111';
  const user={id:learner,aud:'authenticated',role:'authenticated',email:'maintenance@example.test',created_at:'2026-01-01T00:00:00Z'};
  const token={access_token:'fixture-token',refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user};
  let epoch=0, resetCount=0;
  const synced=[];
  async function signedDevice(){
    const profile=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await profile.addInitScript(({key,value})=>localStorage.setItem(key,JSON.stringify(value)),{key:'sb-'+new URL(endpoint).hostname.split('.')[0]+'-auth-token',value:token});
    await profile.route(endpoint+'/**',async route=>{
      const path=new URL(route.request().url()).pathname;
      const result=data=>route.fulfill({json:data});
      const header=route.request().headers()['x-client-info'];
      if(path.endsWith('/get_lusolex_epoch'))return result(epoch);
      if(path.endsWith('/reset_lusolex_account')){
        assert.equal(header,'lusolex-epoch-0');
        assert.equal(route.request().postDataJSON().confirmation,'RESET ACCOUNT');
        resetCount++;epoch++;return result(epoch);
      }
      if(path.endsWith('/sync_lusolex_v2')){
        if(header!=='lusolex-epoch-'+epoch)return route.fulfill({status:403,json:{message:'stale'}});
        synced.push(header);return result({changes:[],sessions:[]});
      }
      if(path.endsWith('/user'))return result(user);
      if(path.endsWith('/token'))return result(token);
      return result([]);
    });
    const page=await profile.newPage();await page.goto(url+'#settings');
    await page.getByText('Maintenance',{exact:true}).click();
    await page.locator('button').filter({hasText:'Reset account'}).waitFor();
    await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Reset account')&&!b.disabled));
    return {profile,page};
  }
  const first=await signedDevice(),second=await signedDevice();
  await first.page.getByRole('button',{name:'Reset account',exact:true}).click();
  assert.equal(await first.page.getByRole('button',{name:'Confirm deletion'}).isEnabled(),false);
  await first.page.getByRole('textbox',{name:'Confirmation'}).fill('RESET ACCOUNT');
  await first.page.getByRole('button',{name:'Confirm deletion'}).click();
  await first.page.waitForFunction(id=>localStorage.getItem('lusolex.account.epoch:'+id)==='1',learner);
  await first.page.getByRole('heading',{name:'Settings',exact:true}).waitFor();
  await second.page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await second.page.waitForFunction(id=>localStorage.getItem('lusolex.account.epoch:'+id)==='1',learner);
  await second.page.waitForFunction(async id=>(await indexedDB.databases()).some(db=>db.name==='lusolex-account-'+id+'-epoch-1'),learner);
  assert.equal(resetCount,1);
  assert.ok(synced.includes('lusolex-epoch-1'));
  await first.profile.close();await second.profile.close();
  console.log('PASS reduced precache, refresh preserves local data, confirmed device deletion scopes data, recovery page, two signed-in devices switch generation');
}finally{await browser.close();}
