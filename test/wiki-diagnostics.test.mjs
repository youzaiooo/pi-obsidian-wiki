import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { buildIndex } from '../src/index/builder.mjs';
import { getAgentIndexCacheDir, getIndexPath, loadIndex, writeIndex } from '../src/index/storage.mjs';
import { inspectWikiStatus } from '../src/index/status.mjs';
import { lintWikiVault } from '../src/index/lint.mjs';
import { getEmbeddingDestination } from '../src/embeddings/openai.mjs';
import { EMBEDDING_INDEX_VERSION } from '../src/embeddings/storage.mjs';

function fixture(t) {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-diagnostics-')));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const vault = path.join(temp, 'vault');
  const agent = path.join(temp, 'agent');
  fs.mkdirSync(path.join(vault, '.pi-wiki'), { recursive: true });
  fs.mkdirSync(agent);
  const write = (name, body) => {
    const file = path.join(vault, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };
  return { temp, vault, agent, write };
}

const config = { semantic: { enabled: true, weight: 0.5, embedder: 'openai:fake' } };

test('inspectWikiStatus 分开报告 agent 私有词法快照、向量快照和本地授权，不推断覆盖或连通', t => {
  const { vault, agent, write } = fixture(t);
  // Restrict the test to its own synthetic authorization environment.
  const authorized = { PI_WIKI_EMBEDDINGS_VAULT: vault, PI_WIKI_EMBEDDINGS_BASE_URL: 'http://127.0.0.1:1234/v1' };
  const inspect = (semantic = config.semantic) => inspectWikiStatus(vault, agent, { semantic });
  const dir = getAgentIndexCacheDir(agent);
  const lexical = getIndexPath(vault, dir);
  const vector = path.join(path.dirname(lexical), 'embeddings.json');
  const cold = inspect();
  assert.equal(cold.lexical.state, 'missing');
  assert.equal(cold.vector.state, 'missing');
  assert.equal(cold.semantic.queryAvailability, 'unavailable');
  assert.deepEqual(fs.readdirSync(agent), []);
  write('a.md', '# Page');
  const built = buildIndex(vault, { forceRebuild: true });
  writeIndex(vault, built, dir);
  write('b.md', '# Not in snapshot');
  const provider = getEmbeddingDestination(vault, config.semantic, authorized);
  fs.writeFileSync(vector, JSON.stringify({ version: EMBEDDING_INDEX_VERSION, vault, provider: provider.id,
    dimensions: 2, pages: { 'a.md': { hash: '0'.repeat(64), vector: [1, 0] } } }), { mode: 0o600 });
  const disabled = inspect({ ...config.semantic, enabled: false });
  assert.equal(disabled.lexical.state, 'valid');
  assert.equal(disabled.lexical.pages, 1);
  assert.equal(disabled.lexical.builtAt, built.builtAt);
  assert.equal(disabled.lexical.freshness, 'unknown');
  assert.equal(disabled.vector.state, 'valid');
  assert.equal(disabled.vector.pages, 1);
  assert.equal(disabled.vector.coverage, 'unknown');
  assert.equal(disabled.vector.compatibility, 'unknown');
  assert.equal(disabled.semantic.enabled, false);
  assert.equal(disabled.semantic.connectivity, 'unknown');
  fs.writeFileSync(lexical, '{');
  fs.writeFileSync(vector, 'null');
  assert.equal(inspect().lexical.state, 'invalid');
  assert.equal(inspect().vector.state, 'invalid');
  fs.truncateSync(lexical, 64 * 1024 * 1024 + 1);
  assert.equal(inspect().lexical.state, 'unknown');
  fs.unlinkSync(lexical);
  fs.linkSync(vector, lexical);
  assert.equal(inspect().lexical.state, 'unreadable');
  assert.equal(inspect().vector.state, 'unreadable');
});

test('inspectWikiStatus 拒绝可解析但结构损坏的快照，不改变词法消费者', t => {
  const { vault, agent, write } = fixture(t);
  write('a.md', '[[b]]');
  write('b.md', '# b');
  const cacheDir = getAgentIndexCacheDir(agent);
  const built = buildIndex(vault, { forceRebuild: true });
  assert.deepEqual(built.graph.inbound['b.md'], ['a.md']);
  for (const corrupt of [
    index => { index.files['a.md'].size = -1; },
    index => { index.files['a.md'].size = 1.5; },
    index => { index.graph.inbound['b.md'] = [null]; },
    index => { index.graph.inbound['b.md'] = ['../a.md']; },
  ]) {
    const index = structuredClone(built);
    corrupt(index);
    writeIndex(vault, index, cacheDir);
    assert.equal(loadIndex(vault, cacheDir).valid, true);
    const { lexical } = inspectWikiStatus(vault, agent, config);
    assert.equal(lexical.state, 'invalid');
    assert.equal(lexical.reason, 'invalid-snapshot-metadata');
  }
});

test('lintWikiVault 使用受限 Markdown 视图：精确路径、别名碰撞、章节、重复和入链', async t => {
  const { temp, vault, write } = fixture(t);
  write('a/Source.md', `---\r\naliases: [from]\r\n---\r\n# source
[[Same]] [[Same.md|另一个显示标签]] [[Same|别的文字]] [[./Same#Some heading]]
[[b/Same]] [[../Named#Anchor]] [[alias]] [[Alias]] [[Missing#h]] [[#Local heading]]
[[../excluded/Hidden]] [[nested/Private]] [[../nested/Private]] [[../archive.png]] [[../../outside]]
[[#^block]] [[b/Same#^block]] [[https://example.invalid/a]] ![[hidden-embed]] \`[[inline]]\`
<!-- [[html-comment]] --> %% [[comment]] %% [normal](missing.md)
\`\`\`md
[[in-code]]
\`\`\`
    [[indented]]
\\[[escaped]] [[soft]] [[hard]]
`);
  write('a/Same.md', '# same A');
  write('b/Same.md', '# same B');
  write('Named.md', '---\naliases: [alias, Shared]\n---\n# Named');
  write('Shared.md', '[[Shared]]');
  write('Self.md', '[[Self]]');
  write('excluded/Hidden.md', '[[excluded-private]]');
  write('nested/.pi-wiki/config.json', '{');
  write('nested/Private.md', '[[nested-private]]');
  fs.writeFileSync(path.join(temp, 'outside.md'), '[[outside-sentinel]]');
  fs.symlinkSync(path.join(temp, 'outside.md'), path.join(vault, 'soft.md'));
  fs.linkSync(path.join(temp, 'outside.md'), path.join(vault, 'hard.md'));
  const opendir = fs.opendirSync;
  const open = fs.openSync;
  const outsideScope = [path.join(vault, 'excluded'), path.join(vault, 'nested')];
  const listed = t.mock.method(fs, 'opendirSync', (directory, ...args) => {
    assert.ok(!outsideScope.includes(directory), '不遍历排除目录和子库');
    return opendir(directory, ...args);
  });
  const opened = t.mock.method(fs, 'openSync', (file, ...args) => {
    assert.ok(!outsideScope.some(dir => file.startsWith(dir + path.sep)), '不读排除页和子库');
    return open(file, ...args);
  });
  const report = await lintWikiVault(vault, { excludePaths: ['excluded'] });
  listed.mock.restore();
  opened.mock.restore();
  assert.equal(report.pages, 6);
  assert.equal(report.nestedVaultsSkipped, 1);
  assert.equal(report.uncheckedSections, 3);
  assert.equal(report.skippedLinks, 8);
  assert.deepEqual(report.counts, { broken: 4, ambiguous: 3, duplicate: 2, orphan: 3 });
  assert.deepEqual(report.findings.filter(x => x.kind === 'broken').map(x => x.target), ['Alias', 'Missing#h', 'hard', 'soft']);
  assert.deepEqual(report.findings.find(x => x.kind === 'ambiguous' && x.target === 'Same').candidates, ['a/Same.md', 'b/Same.md']);
  assert.deepEqual(report.findings.filter(x => x.kind === 'duplicate').map(x => x.name), ['Same', 'Shared']);
  assert.deepEqual(report.findings.filter(x => x.kind === 'orphan').map(x => x.path), ['Self.md', 'Shared.md', 'a/Source.md']);
  assert.equal(report.freshness, 'point-in-time-unverified');
  assert.equal(report.truncated, false);
  assert.doesNotMatch(JSON.stringify(report), /Private|outside-sentinel|nested-private|excluded-private/);
});

test('lintWikiVault 不让未配对反引号及代码/注释相互误屏蔽', async t => {
  const { vault, write } = fixture(t);
  write('Target.md', '# Target');
  for (const source of [
    '字面反引号：`\n[[Target]]',
    '<!--\n```\n-->\n[[Target]]',
    '```\n<!-- %% [[inside-fence]]\n```\n[[Target]]',
    '文本 `` ` [[inside-code]] ``\n[[Target]]',
    '文本 `跨行\n[[inside-code]]`\n[[Target]]',
  ]) {
    write('Source.md', source);
    const report = await lintWikiVault(vault);
    assert.deepEqual(report.findings, [{ kind: 'orphan', path: 'Source.md' }], source);
  }
});

test('lintWikiVault 明示列表/字段/候选截断，保留准确总数并支持读中取消', async t => {
  const { vault, write } = fixture(t);
  write('z.md', Array.from({ length: 85 }, (_, i) => `[[gap ${String(i).padStart(2, '0')} ${'x'.repeat(300)}]]`).join('\n'));
  for (let i = 0; i < 15; i++) write(`${String(i).padStart(2, '0')}/z.md`, '# z');
  write('a.md', '[[z]]');
  const report = await lintWikiVault(vault);
  assert.deepEqual(report, await lintWikiVault(vault));
  assert.equal(report.counts.broken, 85);
  assert.equal(report.truncated, true);
  assert.ok(report.findings.length <= 50);
  assert.ok(JSON.stringify(report.findings).length <= 8001);
  assert.equal(report.findings[0].candidateCount, 16);
  assert.equal(report.findings[0].candidates.length, 8);
  assert.match(report.findings[1].target, /…$/);
  const abort = new AbortController();
  const pending = lintWikiVault(vault, { signal: abort.signal });
  await setImmediate();
  abort.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  write('huge.md', 'x');
  fs.truncateSync(path.join(vault, 'huge.md'), 4 * 1024 * 1024 + 1);
  await assert.rejects(lintWikiVault(vault), { code: 'NOTE_TOO_LARGE' });
});

test('lintWikiVault 恢复枚举时不列出新子库或已排队后代', async t => {
  const { vault, write } = fixture(t);
  const outer = path.join(vault, 'outer');
  for (let i = 0; i < 40; i++) write(`outer/${i}/page.md`, '# page');
  const opendir = fs.opendirSync;
  const ready = Promise.withResolvers();
  const listed = [];
  let reads = 0;
  const mock = t.mock.method(fs, 'opendirSync', (directory, ...args) => {
    listed.push(directory);
    const dir = opendir(directory, ...args);
    if (directory === outer) {
      const read = dir.readSync.bind(dir);
      dir.readSync = () => {
        if (++reads === 30) ready.resolve();
        return read();
      };
    }
    return dir;
  });
  const pending = lintWikiVault(vault);
  await Promise.race([ready.promise, pending.then(() => assert.fail('需要在已有排队后代的批次内变更范围'))]);
  fs.mkdirSync(path.join(outer, '.pi-wiki'));
  await assert.rejects(pending, { code: 'SCOPE_CHANGED' });
  assert.deepEqual(listed, [vault, outer]);
  assert.equal(reads, 30, '恢复时不得继续读取已打开的新子库目录');
  mock.mock.restore();
  fs.rmdirSync(path.join(outer, '.pi-wiki'));
  listed.length = 0;
  const closed = t.mock.method(fs, 'opendirSync', (directory, ...args) => {
    listed.push(directory);
    const dir = opendir(directory, ...args);
    if (directory === outer) {
      const close = dir.closeSync.bind(dir);
      dir.closeSync = () => {
        close();
        fs.mkdirSync(path.join(outer, '.pi-wiki'));
      };
    }
    return dir;
  });
  await assert.rejects(lintWikiVault(vault), { code: 'SCOPE_CHANGED' });
  assert.deepEqual(listed, [vault, outer], '出队时复查祖先，不能打开刚转为子库的后代');
  closed.mock.restore();
  assert.equal(Object.keys(buildIndex(vault, { forceRebuild: true }).files).length, 40, '保留原词法范围');
});

test('lintWikiVault 对全部枚举条目计预算，附件密集目录也可取消并关闭句柄', async t => {
  const { vault, write } = fixture(t);
  for (let i = 0; i < 40; i++) write(`attachments/${i}.txt`, '');
  const opendir = fs.opendirSync;
  const attachments = path.join(vault, 'attachments');
  let reads = 0;
  let closes = 0;
  const ready = Promise.withResolvers();
  t.mock.method(fs, 'opendirSync', (directory, ...args) => {
    const dir = opendir(directory, ...args);
    if (directory === attachments) {
      const read = dir.readSync.bind(dir);
      const close = dir.closeSync.bind(dir);
      dir.readSync = () => {
        if (++reads === 10) ready.resolve();
        return read();
      };
      dir.closeSync = () => { closes++; close(); };
    }
    return dir;
  });
  // The root marker and directory consume two entries; the fourth filtered attachment exceeds the cap.
  await assert.rejects(lintWikiVault(vault, { maxDirectoryEntries: 5 }), { code: 'SCAN_LIMIT' });
  assert.equal(reads, 4);
  assert.equal(closes, 1);
  const abort = new AbortController();
  const pending = lintWikiVault(vault, { signal: abort.signal });
  await Promise.race([ready.promise, pending.then(() => assert.fail('附件枚举需让出执行'))]);
  abort.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(closes, 2);
  assert.ok(reads < 44, '取消必须在枚举完成之前生效');
});

test('lintWikiVault 在读取后发现新子库时不返回旧范围诊断', async t => {
  const { vault, write } = fixture(t);
  write('later/page.md', '[[secret]]');
  const reading = Promise.withResolvers();
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', (file, ...args) => {
    if (file === path.join(vault, 'later/page.md')) reading.resolve();
    return open(file, ...args);
  });
  const pending = lintWikiVault(vault);
  await Promise.race([reading.promise, pending.then(() => assert.fail('扫描需实际读页'))]);
  fs.mkdirSync(path.join(vault, 'later/.pi-wiki'));
  await assert.rejects(pending, { code: 'SCOPE_CHANGED' });
});
