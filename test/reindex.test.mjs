import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { reindexIndex } from '../src/index/builder.mjs';
import { getIndexPath, getAgentIndexCacheDir, loadIndex } from '../src/index/storage.mjs';

function fixture(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-reindex-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const vault = path.join(base, 'vault');
  const agent = path.join(base, 'agent');
  fs.mkdirSync(path.join(vault, '.pi-wiki'), { recursive: true });
  fs.mkdirSync(agent);
  const cacheDir = getAgentIndexCacheDir(agent);
  const write = (name, text) => {
    const file = path.join(vault, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  return { base, vault, agent, cacheDir, write, snapshot: () => fs.readFileSync(getIndexPath(vault, cacheDir)) };
}

test('reindexIndex increments, force reparses only current lexical target and preserves vector sidecar', async t => {
  const f = fixture(t);
  f.write('a.md', '# alpha'); f.write('excluded/b.md', '# beta');
  const first = await reindexIndex(f.vault, { cacheDir: f.cacheDir, excludePaths: ['excluded'], autoRebuild: false });
  assert.deepEqual(first.counts, { added: 1, updated: 0, reused: 0, removed: 0 });
  const vector = path.join(path.dirname(getIndexPath(f.vault, f.cacheDir)), 'embeddings.json');
  fs.writeFileSync(vector, 'vector sentinel');
  f.write('a.md', '# changed'); f.write('c.md', '# charlie');
  fs.rmSync(path.join(f.vault, 'excluded'), { recursive: true });
  const incremental = await reindexIndex(f.vault, { cacheDir: f.cacheDir, excludePaths: ['excluded'], autoRebuild: false });
  assert.deepEqual(incremental.counts, { added: 1, updated: 1, reused: 0, removed: 0 });
  assert.equal(incremental.full, false);
  const forced = await reindexIndex(f.vault, { cacheDir: f.cacheDir, force: true, autoRebuild: false });
  assert.equal(forced.counts.updated, 2);
  assert.equal(forced.counts.reused, 0);
  assert.equal(fs.readFileSync(vector, 'utf8'), 'vector sentinel');
  assert.equal(loadIndex(f.vault, f.cacheDir).valid, true);
});

test('invalid or stale snapshot fully refreshes and scan failures/cancel preserve previous bytes', async t => {
  const f = fixture(t);
  f.write('a.md', '# alpha');
  await reindexIndex(f.vault, { cacheDir: f.cacheDir });
  const original = f.snapshot();
  f.write('huge.md', 'x'.repeat(4 * 1024 * 1024 + 1));
  await assert.rejects(reindexIndex(f.vault, { cacheDir: f.cacheDir }), { code: 'NOTE_TOO_LARGE' });
  assert.deepEqual(f.snapshot(), original);
  fs.rmSync(path.join(f.vault, 'huge.md'));
  f.write('a.md', '# changed to require a read');
  const originalOpen = fs.openSync;
  fs.openSync = (...args) => {
    if (args[0] === path.join(f.vault, 'a.md')) throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    return originalOpen(...args);
  };
  try { await assert.rejects(reindexIndex(f.vault, { cacheDir: f.cacheDir }), { code: 'EACCES' }); }
  finally { fs.openSync = originalOpen; }
  assert.deepEqual(f.snapshot(), original);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(reindexIndex(f.vault, { cacheDir: f.cacheDir, signal: abort.signal }), { name: 'AbortError' });
  assert.deepEqual(f.snapshot(), original);
  fs.writeFileSync(getIndexPath(f.vault, f.cacheDir), '{ invalid');
  const rebuilt = await reindexIndex(f.vault, { cacheDir: f.cacheDir });
  assert.equal(rebuilt.full, true);
  assert.equal(Object.keys(rebuilt.index.files).length, 1);
});

test('reindex scan budgets reject over-limit synthetic vaults without replacing or leaving temporary snapshots', async t => {
  const cases = [
    { name: 'pages', entries: 5001, kind: 'file', code: 'SCAN_LIMIT' },
    { name: 'bytes', entries: 17, kind: 'sparse', code: 'SCAN_LIMIT' },
    { name: 'directories', entries: 20001, kind: 'directory', code: 'SCAN_LIMIT' },
    { name: 'entries', entries: 100001, kind: 'other', code: 'SCAN_LIMIT' },
  ];
  for (const item of cases) {
    const f = fixture(t);
    f.write('old.md', '# previous snapshot');
    await reindexIndex(f.vault, { cacheDir: f.cacheDir });
    const previous = f.snapshot();
    for (let index = 0; index < item.entries; index++) {
      const name = `${item.name}-${String(index).padStart(6, '0')}${item.kind === 'file' || item.kind === 'sparse' ? '.md' : ''}`;
      const target = path.join(f.vault, name);
      if (item.kind === 'directory') fs.mkdirSync(target);
      else if (item.kind === 'sparse') {
        const fd = fs.openSync(target, 'w');
        fs.ftruncateSync(fd, index === 16 ? 1 : 4 * 1024 * 1024);
        fs.closeSync(fd);
      } else fs.writeFileSync(target, '');
    }
    await assert.rejects(reindexIndex(f.vault, { cacheDir: f.cacheDir }), { code: item.code }, item.name);
    assert.deepEqual(f.snapshot(), previous, `${item.name} limit keeps prior snapshot byte-for-byte`);
    const snapshotDir = path.dirname(getIndexPath(f.vault, f.cacheDir));
    assert.deepEqual(fs.readdirSync(snapshotDir), ['index.json'], `${item.name} limit leaves no temporary snapshot`);
  }
});

test('publication failure retains existing snapshot; cache path remains agent and vault isolated', async t => {
  const f = fixture(t);
  f.write('a.md', '# alpha');
  await reindexIndex(f.vault, { cacheDir: f.cacheDir });
  const original = f.snapshot();
  const rename = fs.renameSync;
  fs.renameSync = (...args) => { if (args[1] === getIndexPath(f.vault, f.cacheDir)) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); return rename(...args); };
  try { await assert.rejects(reindexIndex(f.vault, { cacheDir: f.cacheDir, force: true }), { code: 'ENOSPC' }); }
  finally { fs.renameSync = rename; }
  assert.deepEqual(f.snapshot(), original);
  const otherVaultPath = getIndexPath(path.join(f.base, 'different-vault'), f.cacheDir);
  const otherAgentPath = getIndexPath(f.vault, getAgentIndexCacheDir(path.join(f.base, 'other-agent')));
  assert.notEqual(otherVaultPath, getIndexPath(f.vault, f.cacheDir));
  assert.notEqual(otherAgentPath, getIndexPath(f.vault, f.cacheDir));
});
