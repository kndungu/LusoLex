import {readFile,stat} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
const html=await readFile('dist/index.html','utf8');
const sw=await readFile('dist/sw.js','utf8');
const shell=[...sw.matchAll(/\burl:"([^"]+)",revision:/g)].map(m=>m[1]);
const startup=[...html.matchAll(/(?:src|href)="[^"]*?(assets\/[^"]+\.js)"/g)].map(m=>m[1]);
assert.ok(shell.includes('index.html') && startup.length);
assert.ok(!shell.some(path=>/\.wasm$|shared-media\/|\/(pdf[.-]|english-worker-|source-audio-worker-|worker\.min-)/.test(path)));
let bytes=0, scripts=0, compressed=0;
for(const file of shell) bytes+=(await stat('dist/'+file)).size;
for(const file of startup){
  assert.ok(shell.includes(file),file);
  const buffer=await readFile('dist/'+file);
  assert.ok(buffer.length<1_000_000,file);
  scripts+=buffer.length;
  compressed+=gzipSync(buffer).length;
}
console.log({precacheBytes:bytes,initialJS:scripts,initialGzip:compressed});
assert.ok(bytes<2_500_000);
assert.ok(scripts<1_000_000);
assert.ok(compressed<420_000);
