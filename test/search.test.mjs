import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { WikiSearch, parseConfig } from '../src/search.mjs';

const base = await fs.mkdtemp(path.join(os.tmpdir(), 'wiki-fixture-'));
after(async () => fs.rm(base, { recursive: true, force: true }));
const a = path.join(base,'a'), b = path.join(base,'b'), other = path.join(base,'other');
for (const p of [a,b,other]) await fs.mkdir(p);
await fs.writeFile(path.join(a,'same.md'),'中文 交换机 alpha');
await fs.writeFile(path.join(b,'same.md'),'中文 交换机 alpha 后库');
await fs.writeFile(path.join(b,'blank.md'),'');
await fs.writeFile(path.join(other,'secret.md'),'中文 交换机 不授权');
await fs.writeFile(path.join(a,'big.md'), Buffer.alloc(1024*1024+1, 65));
await fs.symlink(path.join(other,'secret.md'),path.join(a,'escape.md'));
await fs.symlink(other,path.join(a,'escape-dir'));
async function digest(dir) {
  const parts=[]; for (const e of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))) { const p=path.join(dir,e.name); parts.push(e.name+':'+(e.isSymbolicLink() ? await fs.readlink(p) : e.isDirectory() ? await digest(p) : createHash('sha256').update(await fs.readFile(p)).digest('hex'))); } return createHash('sha256').update(parts.join('\n')).digest('hex');
}
const before = await digest(base);
test('纯配置解析和 fail-closed', async () => {
  assert.deepEqual(parseConfig('~/a, /b', '/home/test'), ['/home/test/a','/b']);
  for (const v of [undefined,'','/x,','relative']) assert.throws(()=>parseConfig(v));
  const s=new WikiSearch(); await assert.rejects(s.search(`${a},${base}/missing`, '中文')); await assert.rejects(s.search(undefined,'中文'));
});
test('优先顺序、库隔离、中文、重复名和边界', async () => {
  const s=new WikiSearch(); let r=await s.search(`${a},${b}`,'中文 交换机');
  assert.deepEqual(r.results.map(x=>x.vault),['a','b']); assert.deepEqual(r.results.map(x=>x.path),['same.md','same.md']);
  assert.equal(r.stats.large,1); assert.equal(r.results[0].snippet.includes('交换机'),true);
  r=await s.search(a,'不授权'); assert.equal(r.total,0); assert.equal(r.stats.symlinks,2); assert.equal(r.scopeComplete,false);
  r=await s.search(`${a},${b}`,'中文',{limit:1}); assert.equal(r.truncated,true);
  await assert.rejects(s.search(`${a},${a}`,'中文'));
  await assert.rejects(s.search(a,''));
});
test('索引复用、改动和新增发现', async () => {
  const s=new WikiSearch(); const first=await s.search(b,'新增'); assert.equal(first.total,0);
  const second=await s.search(b,'新增'); assert.equal(second.stats.read,0); assert.equal(second.stats.reused,2);
  await fs.writeFile(path.join(b,'new.md'),'新增 中文');
  const third=await s.search(b,'新增'); assert.equal(third.total,1); assert.equal(third.stats.read,1);
  await fs.writeFile(path.join(b,'same.md'),'修改后 中文');
  assert.equal((await s.search(b,'修改后')).total,1);
  await fs.unlink(path.join(b,'new.md'));
  assert.equal((await s.search(b,'新增')).total,0);
  await fs.writeFile(path.join(b,'same.md'),'中文 交换机 alpha 后库');
});
test('测试前后夹具内容哈希不变', async () => assert.equal(await digest(base),before));
test('Unicode 展开和仅文件名命中摘要', async () => {
  const dir=await fs.mkdtemp(path.join(base,'unicode-'));
  await fs.writeFile(path.join(dir,'filenameonly.md'), 'İ'.repeat(300)+'TARGET');
  const s=new WikiSearch();
  assert.match((await s.search(dir,'target')).results[0].snippet,/TARGET/);
  assert.ok((await s.search(dir,'filenameonly')).results[0].snippet.length > 0);
  await fs.rm(dir,{recursive:true});
});
test('硬链接拒绝，取消与全局并发释放', async () => {
  const dir=await fs.mkdtemp(path.join(base,'links-'));
  const outside=path.join(base,'hard-outside.md');
  await fs.writeFile(outside,'秘密'); await fs.link(outside,path.join(dir,'linked.md'));
  const s=new WikiSearch(); await assert.rejects(s.search(dir,'秘密'),/硬链接/);
  await fs.unlink(path.join(dir,'linked.md')); await fs.unlink(outside);
  const controller=new AbortController(); controller.abort();
  await assert.rejects(s.search(dir,'x',{signal:controller.signal}));
  const first=s.search(dir,'x'); await assert.rejects(new WikiSearch().search(dir,'x'),/并发/); await first;
  await fs.rm(dir,{recursive:true});
});
test('深度与目录项预算超限不返回部分结果', async () => {
  const dir=await fs.mkdtemp(path.join(base,'budget-')); let p=dir;
  for(let i=0;i<33;i++){ p=path.join(p,'d'); await fs.mkdir(p); }
  await assert.rejects(new WikiSearch().search(dir,'x'),/深度/);
  await fs.rm(dir,{recursive:true});
  const entries=await fs.mkdtemp(path.join(base,'entries-'));
  for(let i=0;i<50001;i++) await fs.writeFile(path.join(entries,String(i)), '');
  await assert.rejects(new WikiSearch().search(entries,'x'),/目录项上限/);
  await fs.rm(entries,{recursive:true});
});
