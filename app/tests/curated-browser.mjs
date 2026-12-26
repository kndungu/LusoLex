import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const url = process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4173/';
const endpoint = process.env.LUSOLEX_TEST_SUPABASE_URL;
if (!endpoint) throw new Error('Provide the configured Supabase URL through LUSOLEX_TEST_SUPABASE_URL.');
const user = { id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated',
  role: 'authenticated', email: 'learner@example.test', created_at: '2026-01-01T00:00:00Z' };
const token = { access_token: 'fixture-token', refresh_token: 'fixture-refresh', token_type: 'bearer',
  expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
const browser = await chromium.launch({ executablePath: process.env.LUSOLEX_CHROME, headless: true,
  args: ['--disable-background-networking'] });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const authStorageKey = 'sb-' + new URL(endpoint).hostname.split('.')[0] + '-auth-token';
  await context.addInitScript(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)),
    { key: authStorageKey, value: token });
  // Exercise the real packaged study audio and examples against an isolated mock account.
  const {readFile,readdir} = await import('node:fs/promises');
  const {createHash} = await import('node:crypto');
  const {verifyBundle} = await import('../src/pack.ts');
  const file = (await readdir('../private/packs')).find(name=>name.startsWith('pt-sporting-study-support-'));
  const bundle = await readFile('../private/packs/'+file);
  const {pack}=await verifyBundle(JSON.parse(bundle));
  const sources = JSON.parse(await readFile(process.env.LUSOLEX_SPORTING_FIXTURE)).sources;
  const documents = new Map(), definitions = new Map();
  function sorted(value) {
    if (Array.isArray(value)) return value.map(sorted);
    return value && typeof value==='object' ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,sorted(value[k])])) : value;
  }
  const catalog = sources.map(({title,document,cards},i)=>{
    const source_id=createHash('sha256').update(JSON.stringify(sorted(document))).digest('hex');
    const collection_id='source-'+source_id;
    const pack_key=collection_id+'@1.0.'+(i===0?2:0);
    documents.set(source_id,document);
    definitions.set(pack_key,cards);
    return {title,source_id,collection_id,pack_key,current_release:true,locale:'pt-PT',entry_count:cards.length,cover:i?'sporting-march':'sporting-chant'};
  });
  const changes = sources[0].cards.map(({sense},i)=>({sequence:i+1,kind:'introduction',key:sense.id,
    value:{entryId:sense.id,introducedAt:new Date(Date.now()-(i<9?0:86400000)).toISOString()}}));
  for (const row of [...catalog].reverse()) changes.push({sequence:changes.length+1,kind:'selection',key:'collection',value:row.collection_id});
  await context.route(endpoint+'/**',async route=>{
    const {pathname,searchParams}=new URL(route.request().url());
    const key=searchParams.get('pack_key')?.slice(3);
    const json=value=>route.fulfill({json:value});
    if(pathname.endsWith('/sync_lusolex_v2')) return json({changes:changes.filter(c=>c.sequence>route.request().postDataJSON().after_sequence),sessions:[]});
    if(pathname.endsWith('/study_source_releases')) return json(key?[{definition:definitions.get(key)}]:catalog);
    if(pathname.endsWith('/study_source_documents')) return json([{source:documents.get(searchParams.get('source_id').slice(3))}]);
    if(pathname.endsWith('/study_pack_releases')) return json(key?[{pack_key:pack.key,collection_id:pack.id,current_release:true,object_path:'audio.json',manifest_hash:pack.manifestHash}]:[]);
    if(pathname.endsWith('/audio.json')) return route.fulfill({body:bundle,contentType:'application/json'});
    if(pathname.endsWith('/user')) return json(user);
    if(pathname.endsWith('/token')) return json(token);
    return json([]);
  });
  const page=await context.newPage();
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(10000);
  const link=name=>page.getByRole('link',{name,exact:true}).click();
  const button=name=>page.getByRole('button',{name});
  await page.goto(url+'#today');
  await page.getByText('30 of 30 studied',{exact:true}).waitFor();
  await button(/Continue with Sporting CP · A Marcha/).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await link('Library');
  await page.getByText(/Curated vocabulary/).waitFor();
  assert.equal(await button('Reprocess vocabulary').count(),0);
  await link('Today');
  await button(/^New words/).click();
  await page.getByRole('region',{name:'New word preview'}).waitFor();
  await context.setOffline(true);
  await button(/Continue with Sporting CP · A Marcha/).click();
  await button(/^Continue$/).click();
  await page.getByText('10 / 10 ✓',{exact:true}).waitFor();
  await page.getByRole('dialog',{name:'New word goal reached!'}).waitFor();
  await button('Keep going').click();
  await link('Today');
  await page.getByText('30 of 30 studied',{exact:true}).waitFor();
  await button(/^New words 1/).click();
  assert.equal(await page.getByRole('region',{name:'New word preview'}).getByRole('listitem').count(),1);
  await button(/Resume Sporting CP · A Marcha/).click();
  await page.getByText('2 of 3',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS curated Mundo 30/30, 9 to 10 from Marcha, no focus change, offline resume');
} finally { await browser.close(); }
