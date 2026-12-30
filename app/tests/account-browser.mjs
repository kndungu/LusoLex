import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const server=createServer(async(req,res)=>{
  try{
    const file=req.url.split('?')[0].replace(/^\/LusoLex\//,'')||'index.html';
    if(file.includes('..'))throw Error();
    const data=await readFile('dist/'+file);
    res.setHeader('content-type',({js:'application/javascript',html:'text/html',css:'text/css',json:'application/json',mp3:'audio/mpeg',webp:'image/webp',svg:'image/svg+xml'})[file.split('.').pop()]||'application/octet-stream');
    res.end(data);
  }catch{res.writeHead(404).end();}
}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
const url='http://127.0.0.1:'+server.address().port+'/LusoLex/';
const browser=process.env.LUSOLEX_BROWSER==='webkit'?await webkit.launch():await chromium.launch({executablePath:process.env.LUSOLEX_CHROME});
const user={id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'guest@example.test',created_at:'2026-01-01T00:00:00Z'};
const token={access_token:'fixture-token',refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,user};
let disabled=true, link, updates=0, exchanges=0, settings=0;
let copied,release,uploads=0;
const changes=[], errors=[], sessions=new Map();
const catalog=JSON.parse(await readFile('dist/courses/catalog.json'));
const old=JSON.parse(await readFile('dist/courses/public-mundo@1.0.1.json'));
const current=catalog.courses.find(c=>c.id===old.id);
assert.notEqual(current.version,old.version);
async function device(){
  const profile=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await profile.route('**/*',async route=>{
    const req=route.request(), u=new URL(req.url()), path=u.pathname;
    if(u.protocol==='blob:' || u.hostname==='127.0.0.1')return route.continue();
    if(!u.hostname.endsWith('.supabase.co'))return route.abort();
    const result=json=>route.fulfill({json});
    if(path.endsWith('/settings')){settings++;return result({disable_signup:disabled,external:{email:true}});}
    if(path.endsWith('/signup')||path.endsWith('/recover')){
      link=u.searchParams.get('redirect_to')+'&code=fixture';
      assert.ok(req.postDataJSON().code_challenge);
      return result(path.endsWith('/signup')?user:{});
    }
    if(path.endsWith('/token')){
      if(u.searchParams.get('grant_type')==='pkce'){exchanges++;assert.ok(req.postDataJSON().code_verifier);}
      return result(token);
    }
    if(path.endsWith('/logout'))return route.fulfill({status:204});
    if(path.endsWith('/user')){if(req.method()==='PUT')updates++;return result(user);}
    if(path.endsWith('/save_lusolex_source_pack')){
      uploads++;
      copied=req.postDataJSON();
      release={collection_id:copied.pack_id,pack_key:copied.pack_id+'@1.0.0',source_id:copied.source_key,
        title:copied.pack_title,locale:copied.pack_locale,current_release:true,entry_count:copied.card_selection.length};
      return result(release.pack_key);
    }
    if(path.endsWith('/study_source_releases'))
      return result(!release?[]:u.searchParams.get('select')==='definition'?[{definition:copied.card_selection}]:[release]);
    if(path.endsWith('/study_source_documents'))return result([{source:copied.document}]);
    if(path.endsWith('/get_lusolex_epoch'))return result(0);
    if(path.endsWith('/sync_lusolex_v2')){
      const {pending,after_sequence}=req.postDataJSON();
      for(const op of pending){
        if(op.kind==='pack-session'){
          if(op.base===(sessions.get(op.key)?.version??null))
            sessions.set(op.key,{collection:op.key,version:op.id,session:op.value});
        }else if(!changes.some(c=>c.id===op.id))changes.push({...op,sequence:changes.length+1});
      }
      return result({changes:changes.slice(after_sequence),sessions:[...sessions.values()]});
    }
    return result([]);
  });
  const page=await profile.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  return page;
}
const button=(page,name)=>page.getByRole('button',{name,exact:typeof name==='string'});
async function login(page){
  await page.goto(url+'#settings');
  await page.locator('input[name=email]').fill(user.email);
  await page.locator('input[name=password]').fill('fixture-only');
  await button(page,'Sign in').click();
  await button(page,'Sign out').waitFor();
}
try{
  const first=await device();
  await first.route('**/courses/catalog.json',route=>route.fulfill({json:{
    ...catalog,courses:catalog.courses.map(c=>c.id===old.id?old:c)
  }}));
  await first.goto(url+'#library');
  await button(first,'Create a pack').click();
  await first.getByLabel('Pack title (optional)').fill('Private vocabulary test');
  await first.getByLabel('Portuguese source text').fill('Água, casa, rua, escola.');
  await button(first,'Import automatically').click();
  await first.getByRole('region',{name:'Pack ready'}).getByText(/4 ready to study/).waitFor();
  await button(first,/O Mundo.*Install/).click();
  await button(first,/O Mundo.*Browse vocabulary/).waitFor().catch(async error=>{
    console.error(await first.getByRole('alert').allTextContents(),errors);throw error;
  });
  assert.equal(settings,0);
  await first.goto(url+'#today');
  await button(first,'Learn new words').click();
  const term=await first.locator('.study-term').innerText();
  await button(first,'Continue').click();
  await first.waitForFunction(term=>document.querySelector('.study-term')?.innerText!==term,term);
  await first.goto(url+'#settings');
  await first.getByText(/New accounts are currently closed/).waitFor();
  assert.equal(await button(first,'Create account').count(),0);
  await button(first,'Forgot password?').click();
  await first.locator('input[name=email]').fill(user.email);
  await button(first,'Send reset link').click();
  await first.getByText(/If that account exists/).waitFor();
  assert.ok(link.startsWith(url+'?account=recover'));
  const other=await device();
  await other.goto(url+'?account=recover&error=access_denied&error_code=otp_expired');
  await other.getByText(/This link could not be used/).waitFor();
  assert.equal(other.url(),url+'#settings');
  await other.goto(link);
  await other.getByText(/This link could not be used/).waitFor();
  assert.equal(exchanges,0);
  await first.goto(link);
  await first.locator('input[name=password]').fill('changed-fixture');
  await first.locator('input[name=repeat]').fill('wrong-fixture');
  await button(first,'Update password').click();
  await first.getByText(/Passwords do not match/).waitFor();
  assert.equal(updates,0);
  await first.locator('input[name=repeat]').fill('changed-fixture');
  await button(first,'Update password').click();
  await first.getByText('Password updated.').waitFor();
  assert.equal(updates,1);
  assert.equal(exchanges,1);
  assert.equal(first.url(),url+'#settings');
  await button(first,'Continue to Settings').click();
  await button(first,'Bring this device’s progress').waitFor();
  assert.ok(!changes.some(c=>c.value==='public-mundo'));
  await button(first,'Bring this device’s progress').click();
  await first.getByText(/Guest progress merged locally/).waitFor();
  for(let i=0;i<60 && !changes.some(c=>c.value==='public-mundo');i++)await first.waitForTimeout(100);
  assert.ok(changes.some(c=>c.value==='public-mundo'));
  assert.equal(uploads,0);
  await first.getByText('Copy a guest pack',{exact:true}).click();
  const choice=first.getByLabel('Guest pack',{exact:true});
  await choice.locator('option').nth(1).waitFor({state:'attached'});
  await choice.selectOption({index:1});
  assert.equal(uploads,0);
  await button(first,'Copy to my account').click();
  await first.getByText(/Copied to your account library/).waitFor();
  assert.equal(uploads,1);
  assert.equal(copied.card_selection.length,4);
  assert.equal(copied.pack_title,'Private vocabulary test');
  assert.ok(copied.card_selection.every(c=>c.sense.packKey.startsWith('public-')));
  await button(first,'Copy to my account').click();
  await first.getByText(/Already in your account library/).waitFor();
  assert.equal(uploads,1);
  await button(other,'Continue to Settings').click();
  const intro=changes.find(c=>c.kind==='introduction');
  assert.ok(intro);
  assert.equal(sessions.get(old.id)?.session.packKey,old.id+'@'+old.version);
  await first.goto(url+'#listen');
  await first.locator('.course-listen select').selectOption(old.id);
  await first.locator('.course-listen').getByRole('button',{name:'Next'}).click();
  for(let i=0;i<60 && !changes.some(c=>c.key==='course-listen:'+old.id);i++)await first.waitForTimeout(100);
  assert.ok(changes.some(c=>c.key==='course-listen:'+old.id));
  const pinned=other.waitForResponse(r=>r.url().endsWith(old.sha256+'.json')&&r.ok());
  await login(other);
  await pinned;
  await other.goto(url+'#library');
  await button(other,/O Mundo.*Browse vocabulary/).waitFor();
  await button(other,/Private vocabulary test.*Browse vocabulary/).waitFor();
  await other.reload();
  await button(other,/O Mundo.*Browse vocabulary/).waitFor();
  const transferred=await other.evaluate(async ({id,key})=>{
    const db=await new Promise(resolve=>{const r=indexedDB.open('lusolex-account-'+id);r.onsuccess=()=>resolve(r.result);});
    const result=await new Promise(resolve=>{const r=db.transaction('introductions').objectStore('introductions').get(key);r.onsuccess=()=>resolve(r.result);});
    db.close();
    return result;
  },{id:user.id,key:intro.key});
  assert.deepEqual(transferred,intro.value);
  await other.goto(url+'#listen');
  await other.locator('.course-listen select').selectOption(old.id);
  await other.getByText('2 / '+current.count,{exact:true}).waitFor();
  const tab=await first.context().newPage();
  await tab.goto(url+'#settings');
  await button(tab,'Sign out').waitFor({timeout:7000});
  await first.goto(url+'#settings');
  await first.getByText('Progress syncs automatically.',{exact:true}).waitFor();
  first.once('dialog',async dialog=>{assert.match(dialog.message(),/Sign out anyway/);await dialog.accept();});
  await button(first,'Sign out').click();
  await first.waitForURL(/#today/);
  await first.goto(url+'#library');
  await button(first,/O Mundo.*Browse vocabulary/).waitFor();
  await tab.getByText(/Your session ended/).waitFor({timeout:7000});
  await tab.close();
  disabled=false;
  await first.goto(url+'#settings');
  await button(first,'Create account').click();
  await first.locator('input[name=email]').fill(user.email);
  await first.locator('input[name=password]').fill('fixture-only');
  await button(first,'Create account').click();
  await first.getByText(/Check your email for a confirmation link/).waitFor();
  assert.ok(link.startsWith(url+'?account=signup'));
  await first.goto(link);
  await first.getByText(/Email confirmed/).waitFor();
  assert.equal(exchanges,2);
  assert.deepEqual(errors,[]);
  console.log('PASS explicit private pack transfer and duplicate prevention, gated signup, recovery, PKCE browser binding, guest consent, older session recovery, Listen handoff, second profile installation, reload and sign-out isolation');
}finally{await browser.close();server.close();}
