import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildIndex, loadOrRefreshIndex } from '../src/index/builder.mjs';
import { getIndexPath } from '../src/index/storage.mjs';
import { search } from '../src/search/recall.mjs';
import { tokenize } from '../src/search/tokenizer.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-wiki-builder-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const vault = path.join(root, 'vault');
  fs.mkdirSync(vault);
  return { vault, cacheDir: path.join(root, 'cache') };
}

test('增量索引检测编辑、等量替换和新增删除，热查询不重写缓存', async t => {
  const { vault, cacheDir } = fixture(t);
  const opts = { cacheDir };
  const write = (file, text) => fs.writeFileSync(path.join(vault, file), text);
  write('a.md', '# meridian');
  write('b.md', '# Beacon\n\n[[a]]');
  assert.deepEqual(loadOrRefreshIndex(vault, opts).graph.inbound, { 'a.md': ['b.md'] });
  const indexPath = getIndexPath(vault, cacheDir);
  const previous = fs.statSync(indexPath);
  loadOrRefreshIndex(vault, opts);
  assert.equal(fs.statSync(indexPath).ino, previous.ino);

  write('a.md', '# verdancy');
  assert.deepEqual((await search(vault, 'verdancy', opts)).results.map(r => r.path), ['a.md']);
  assert.equal((await search(vault, 'meridian', opts)).totalMatches, 0);
  fs.renameSync(path.join(vault, 'b.md'), path.join(vault, 'c.md'));
  const replaced = loadOrRefreshIndex(vault, opts);
  assert.deepEqual(Object.keys(replaced.files), ['a.md', 'c.md']);
  assert.deepEqual(replaced.graph.inbound, { 'a.md': ['c.md'] });
  write('d.md', '# Fern');
  fs.rmSync(path.join(vault, 'a.md'));
  fs.rmSync(path.join(vault, 'c.md'));
  assert.deepEqual(Object.keys(loadOrRefreshIndex(vault, opts).files), ['d.md']);
  const progress = [];
  buildIndex(vault, { ...opts, forceRebuild: true, onProgress: (...args) => progress.push(args) });
  assert.deepEqual(progress, [[1, 1, 'd.md']]);
});

test('索引遵循排除项、自动重建开关和召回阈值', async t => {
  const { vault, cacheDir } = fixture(t);
  for (const dir of ['ignore', 'raw', 'visible']) {
    fs.mkdirSync(path.join(vault, dir));
    fs.writeFileSync(path.join(vault, dir, 'page.md'), '# glacier');
  }
  const opts = { cacheDir, excludePaths: ['ignore'] };
  await assert.rejects(search(vault, 'glacier', { ...opts, autoRebuild: false }), /autoRebuild/);
  const result = await search(vault, 'glacier', opts);
  assert.deepEqual(result.results.map(r => r.path), ['visible/page.md']);
  assert.equal(result.pageCount, 1);
  assert.equal((await search(vault, 'glacier', { ...opts, minScore: 999 })).totalMatches, 0);
  fs.writeFileSync(getIndexPath(vault, cacheDir), '{ broken');
  assert.equal((await search(vault, 'glacier', opts)).totalMatches, 1);
  await assert.rejects(search(vault, 'glacier', { cacheDir, autoRebuild: false }), /过期/);
  assert.equal((await search(vault, 'glacier', { cacheDir })).totalMatches, 2);
});

test('Unicode 分词归一化全角拉丁词，中文不跨标点拼接', async t => {
  const { vault, cacheDir } = fixture(t);
  fs.writeFileSync(path.join(vault, 'dns.md'), '# DNS 冰川笔记');
  assert.deepEqual(tokenize('ＤＮＳ｜冰，川｜𠮷野家'), ['dns', '冰', '川', '𠮷野', '𠮷野家', '野家']);
  assert.deepEqual((await search(vault, 'ＤＮＳ', { cacheDir })).results.map(result => result.path), ['dns.md']);
});
