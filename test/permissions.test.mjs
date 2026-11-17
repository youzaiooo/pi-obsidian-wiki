import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WikiSearch } from '../src/search.mjs';

test('无权限文件会导致整个搜索失败，包括已有缓存', async t => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'wiki-permission-')); const file=path.join(root,'x.md');
  try {
    await fs.writeFile(file,'测试'); const s=new WikiSearch(); await s.search(root,'测试');
    await fs.chmod(file,0);
    try { await fs.access(file,fs.constants.R_OK); t.skip('当前身份可读取 chmod 000 文件'); return; } catch {}
    await assert.rejects(s.search(root,'测试'));
  } finally { await fs.chmod(file,0o600).catch(()=>{}); await fs.rm(root,{recursive:true,force:true}); }
});
