import assert from 'node:assert/strict';
import { readFile,readdir } from 'node:fs/promises';
const { PGlite } = await import(process.env.LUSOLEX_PGLITE_MODULE ?? '@electric-sql/pglite');
const sql=new PGlite();
await sql.exec(`
create role anon;
create role authenticated;
create schema auth;
create schema storage;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create table storage.buckets (id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects (bucket_id text,name text);
alter table storage.objects enable row level security;
grant usage on schema auth,storage to authenticated;
grant select on storage.objects to authenticated;
`);
for(const name of (await readdir('supabase/migrations')).filter(n=>n.endsWith('.sql')).sort())await sql.exec(await readFile('supabase/migrations/'+name,'utf8'));
const alice='11111111-1111-4111-8111-111111111111',bob='22222222-2222-4222-8222-222222222222';
const operation='33333333-3333-4333-8333-333333333333';
await sql.query('insert into auth.users values($1),($2)',[alice,bob]);
await sql.exec('set role authenticated');
async function login(id,epoch){await sql.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",[id,JSON.stringify(epoch===undefined?{}:{'x-client-info':'lusolex-epoch-'+epoch})]);}
async function sync(id,pending=[]){return (await sql.query('select public.sync_lusolex_v2($1,0,$2::jsonb,$3::jsonb) result',[id,JSON.stringify(pending),JSON.stringify({dailyNew:10,retention:.9,timezone:'Europe/Lisbon',spoilers:false})])).rows[0].result;}
const pack='source-'+'a'.repeat(64), source='b'.repeat(64);
async function create(){return sql.query('select public.save_lusolex_source_pack($1,$2,$3,$4,$5::jsonb,$6::jsonb)',[source,pack,'Fixture','pt-BR',JSON.stringify({type:'text',segments:[]}),JSON.stringify([{fixture:true}])]);}
const review={id:operation,kind:'review',key:'fixture-review',value:{rating:3}};
await login(alice,0);assert.equal((await sync(alice,[review])).changes.length,5);await create();
await sql.query('select public.save_lusolex_listen($1,0,$2,$3::jsonb)',[pack,operation,JSON.stringify({collectionId:pack,active:null,tracks:[]})]);
await login(bob,0);assert.equal((await sync(bob,[review])).changes.length,5);await create();
await login(alice,0);await assert.rejects(()=>sql.query("select public.reset_lusolex_account('wrong')"));
assert.equal((await sql.query("select public.reset_lusolex_account('RESET ACCOUNT') epoch")).rows[0].epoch,1);
await assert.rejects(()=>sync(alice,[review]),/account was reset/);
await assert.rejects(create,/account was reset/);
await assert.rejects(()=>sql.query('select public.save_lusolex_listen($1,0,$2,$3::jsonb)',[pack,operation,JSON.stringify({collectionId:pack,active:null,tracks:[]})]),/account was reset/);
await assert.rejects(()=>sql.query('select public.sync_lusolex_internal($1,0,$2::jsonb,$3::jsonb)',[alice,'[]','{}']),/permission denied/);
await login(alice);await assert.rejects(()=>sync(alice,[review]),/account was reset/);
await login(alice,1);const clean=await sync(alice);assert.equal(clean.changes.length,4);assert.ok(clean.changes.every(x=>x.kind==='setting'));
assert.equal((await sql.query('select count(*)::int n from public.study_source_documents')).rows[0].n,0);
assert.equal((await sql.query('select count(*)::int n from public.study_listen_companions')).rows[0].n,0);
await login(bob,0);assert.equal((await sync(bob)).changes.length,5);assert.equal((await sql.query('select count(*)::int n from public.study_source_documents')).rows[0].n,1);
await sql.close();console.log('PASS isolated account reset, stale and legacy clients rejected, other account preserved');
