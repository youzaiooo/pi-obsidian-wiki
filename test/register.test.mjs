import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { registerWikiSearch } from '../src/register.mjs';

test('离线注册及执行工具，使用合成数据', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'wiki-register-'));
  const old = process.env.WIKI_HOME;
  try {
    await fs.writeFile(path.join(root,'test.md'),'合成测试内容');
    process.env.WIKI_HOME = root;
    let tool;
    const Type = { Object: x => x, String: x => x, Integer: x => x, Optional: x => x };
    registerWikiSearch({registerTool: x => { tool = x; }}, Type, text => ({content:text, truncated:false}));
    assert.equal(tool.name,'wiki_search');
    assert.equal(tool.annotations.readOnlyHint,true);
    const result = await tool.execute('test', {query:'合成'}, new AbortController().signal);
    assert.match(result.content[0].text,/合成测试内容/);
    assert.match(result.content[0].text,/不可信/);
  } finally {
    if (old === undefined) delete process.env.WIKI_HOME; else process.env.WIKI_HOME = old;
    await fs.rm(root,{recursive:true,force:true});
  }
});
