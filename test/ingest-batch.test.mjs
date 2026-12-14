import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createIngest } from '../src/ingest.mjs';
import { createIngestBatch, DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE, SYNTHESIS_MAX_CHARS } from '../src/ingest-batch.mjs';
import { ensureProjectPage } from '../src/ensure-page.mjs';
import { loadOrRefreshIndex } from '../src/index/builder.mjs';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-batch-')));
  const vault = path.join(root, 'vault');
  const agentDir = path.join(root, 'agent');
  fs.mkdirSync(path.join(vault, '.pi-wiki'), { recursive: true });
  fs.mkdirSync(path.join(agentDir, 'extension-data/pi-obsidian-wiki'), { mode: 0o700, recursive: true });
  fs.writeFileSync(path.join(agentDir, 'extension-data/pi-obsidian-wiki/ingest-write-grant.json'), JSON.stringify({ projectRoot: vault, vaultRoot: vault }), { mode: 0o600 });
  const scope = { cwd: vault, vaultRoot: vault, identity: 'batch', excludePaths: [] };
  const service = createIngest({ agentDir, getScope: () => scope, parseExcludes: () => [] });
  const batch = createIngestBatch({ agentDir, getScope: () => scope });
  const publish = (page, _draft, check) => ensureProjectPage({ agentDir, getCwd: () => vault, isTrusted: () => true,
    path: page.path, content: page.body, createParents: true, ingestionScope: { ...scope, check }, parseExcludes: () => [], confirm: async () => true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, vault, service, batch, publish };
}
const evidence = 'The sensor recorded 42.';
const synthesis = () => ({ summary: 'The source observes an instrument reading.\n\n![[private]] <img src=https://invalid.test/p>',
  key_takeaways: ['The instrument measured 42.'], entities: [{ title: 'Mira Station', description: 'An observatory.' }],
  concepts: [{ title: 'Spectral Reading', definition: 'A measurement.' }], quotes: [{ text: evidence }], contradictions: ['The earlier log says 41.'] });

test('batch pending order is stable and canonical publication preserves existing notes', async t => {
  const f = fixture(t);
  assert.equal(DEFAULT_BATCH_SIZE, 3);
  assert.equal(MAX_BATCH_SIZE, 5);
  const { source } = await f.service.capture({ kind: 'text', text: evidence, title: 'Station report' });
  for (let i = 0; i < 5; i++) await f.service.capture({ kind: 'text', text: `More evidence ${i}.` });
  assert.equal(f.batch.pending().length, 6);
  assert.equal(f.batch.pending()[0].id, source.id);
  const existing = path.join(f.vault, 'entities/mira-station.md');
  fs.mkdirSync(path.dirname(existing));
  fs.writeFileSync(existing, '# Mira Station\nExisting curated note.\n');
  const draft = await f.batch.stage(source.id, 0, async () => synthesis(), { language: 'fr-FR' });
  assert.equal(draft.coverage.complete, true);
  assert.equal(fs.existsSync(path.join(f.vault, `sources/${source.id}.md`)), false);
  const outcome = await f.batch.apply(source.id, 0, f.publish);
  assert.equal(outcome.complete, true);
  assert.equal(outcome.created.length, 2);
  const summary = fs.readFileSync(path.join(f.vault, `sources/${source.id}.md`), 'utf8');
  assert.match(summary, /status: ingested/);
  assert.match(summary, /矛盾与张力[\s\S]*fr-FR/);
  assert.match(summary, /\[\[entities\/mira-station\]\]/);
  assert.doesNotMatch(summary, /!\[\[private\]\]|<img|https:\/\//);
  assert.equal(fs.readFileSync(existing, 'utf8'), '# Mira Station\nExisting curated note.\n');
  assert.match(fs.readFileSync(path.join(f.vault, 'concepts/spectral-reading.md'), 'utf8'), new RegExp(source.id));
  assert.equal(f.batch.pending().length, 5);
  assert.equal(f.service.pending().length, 5);
  const result = loadOrRefreshIndex(f.vault, { cacheDir: path.join(f.root, 'index'), autoRebuild: true, excludePaths: [] });
  assert.equal(result.files[`sources/${source.id}.md`].title, 'Station report');
  assert.equal((await f.batch.apply(source.id, 0, f.publish)).status, 'already-applied');
});

test('invalid model output, forged quotes, slug collision, cancellation and partial publication remain retryable', async t => {
  const f = fixture(t);
  const { source } = await f.service.capture({ kind: 'text', text: evidence });
  const stage = data => f.batch.stage(source.id, 0, async () => data);
  await assert.rejects(stage(undefined), /有效的结构化/);
  await assert.rejects(stage({ ...synthesis(), quotes: [{ text: 'Fabricated' }] }), /精确摘录/);
  await assert.rejects(stage({ ...synthesis(), entities: [{ title: 'a-b', description: '' }, { title: 'a b', description: '' }] }), /同一页面/);
  const abort = AbortSignal.abort();
  await assert.rejects(f.batch.stage(source.id, 0, async () => synthesis(), { signal: abort }), { name: 'AbortError' });
  const draft = await stage(synthesis());
  const retry = await f.batch.stage(source.id, 0, async () => assert.fail('must reuse saved draft'));
  assert.equal(retry.draftId, draft.draftId);
  await assert.rejects(f.batch.stage(source.id, 0, async () => synthesis(), { revise: '0'.repeat(64) }), /修订基线/);
  const revised = await f.batch.stage(source.id, 0, async () => ({ ...synthesis(), summary: 'Reviewed instrument reading.' }), { revise: draft.revision });
  assert.notEqual(revised.revision, draft.revision);
  assert.match(f.batch.draft(source.id, 0).pages.at(-1).body, /Reviewed instrument reading/);
  const failed = await f.batch.apply(source.id, 0, (page, record, check) => page.path.startsWith('concepts/')
    ? { status: 'permission-denied' } : f.publish(page, record, check));
  assert.equal(failed.status, 'permission-denied');
  assert.equal(failed.created.length, 1);
  assert.equal(f.batch.pending().length, 1);
  assert.equal(fs.existsSync(path.join(f.vault, `sources/${source.id}.md`)), false);
  await assert.rejects(f.batch.stage(source.id, 0, async () => synthesis(), { revise: revised.revision }), /已有落盘产物/);
  assert.equal((await f.batch.apply(source.id, 0, f.publish)).complete, true);
});

test('bounded synthesis reaches a large source tail and later segments advance verified coverage', async t => {
  const f = fixture(t);
  const tail = 'TAIL-OBSERVATION';
  const prefix = 'A'.repeat(SYNTHESIS_MAX_CHARS - 1);
  const sourceText = prefix + '🙂' + tail;
  const { source } = await f.service.capture({ kind: 'text', text: sourceText });
  const staged = await f.batch.stage(source.id, 0, async ({ text }) => {
    assert.equal(text, prefix);
    return { ...synthesis(), quotes: [] };
  });
  assert.equal(staged.coverage.end, prefix.length);
  assert.equal(staged.coverage.complete, false);
  const first = await f.batch.apply(source.id, 0, f.publish);
  assert.equal(first.complete, false);
  assert.match(fs.readFileSync(path.join(f.vault, `sources/${source.id}-0.md`), 'utf8'), /status: partial/);
  const { offset } = f.batch.pending()[0];
  await f.batch.stage(source.id, offset, async ({ text }) => {
    assert.equal(text, '🙂' + tail);
    return { ...synthesis(), quotes: [{ text: tail }] };
  });
  assert.equal((await f.batch.apply(source.id, offset, f.publish)).complete, true);
  const whole = fs.readFileSync(path.join(f.vault, `sources/${source.id}.md`), 'utf8');
  assert.match(whole, /status: ingested[\s\S]*共 2 段/);
  assert.deepEqual(f.batch.pending(), []);
  assert.equal(f.service.read(source.id, undefined, offset).text, '🙂' + tail);
});

test('independent ingest services serialize staging and commit, then recover a missing page', async t => {
  const f = fixture(t);
  const { source } = await f.service.capture({ kind: 'text', text: evidence });
  let entered, release;
  const started = new Promise(resolve => { entered = resolve; });
  const pause = new Promise(resolve => { release = resolve; });
  const first = f.batch.stage(source.id, 0, async () => { entered(); await pause; return synthesis(); });
  await started;
  try { await assert.rejects(f.batch.stage(source.id, 0, async () => assert.fail('duplicate synthesis')), /另一会话/); }
  finally { release(); }
  await first;
  const writing = new Promise(resolve => { entered = resolve; });
  const allow = new Promise(resolve => { release = resolve; });
  const commit = f.batch.apply(source.id, 0, async (...args) => { entered(); await allow; return f.publish(...args); });
  await writing;
  try { assert.equal((await f.batch.apply(source.id, 0, f.publish)).status, 'busy'); }
  finally { release(); }
  assert.equal((await commit).complete, true);
  fs.unlinkSync(path.join(f.vault, 'concepts/spectral-reading.md'));
  assert.equal(f.batch.pending()[0].offset, 0);
  assert.equal((await f.batch.apply(source.id, 0, f.publish)).complete, true);
});

test('draft review and publication reject corrupted or redirected storage and vault paths', async t => {
  const f = fixture(t);
  const { source } = await f.service.capture({ kind: 'text', text: evidence });
  await f.batch.stage(source.id, 0, async () => synthesis());
  const outside = path.join(f.root, 'outside');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(f.vault, 'entities'));
  await assert.rejects(f.batch.apply(source.id, 0, f.publish), /目录不安全/);
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.equal(fs.existsSync(path.join(f.vault, 'sources')), false);
  const data = path.join(f.root, 'agent/extension-data/pi-obsidian-wiki/ingest');
  const scope = path.join(data, fs.readdirSync(data)[0]);
  const record = fs.readdirSync(scope).find(file => file.startsWith('synthesis-'));
  const filename = path.join(scope, record);
  const corrupt = fs.readFileSync(filename, 'utf8').replace('instrument reading', 'fabricated report');
  fs.writeFileSync(filename, corrupt);
  assert.throws(() => f.batch.draft(source.id, 0), /草稿校验失败/);
});

test('synthesis checks every byte of large material before sending its prefix', async t => {
  const f = fixture(t);
  const tail = 'END-OF-SOURCE-742';
  const file = path.join(f.vault, 'large.txt');
  const fd = fs.openSync(file, 'wx');
  try {
    for (let i = 0; i < 5; i++) fs.writeSync(fd, Buffer.alloc(8 * 1024 * 1024, 65));
    fs.writeSync(fd, tail);
  } finally { fs.closeSync(fd); }
  const { source } = await f.service.capture({ kind: 'file', path: 'large.txt' }, undefined, async () => true);
  const answer = await f.batch.stage(source.id, 0, async ({ text }) => {
    assert.equal(text.length, SYNTHESIS_MAX_CHARS);
    return { ...synthesis(), quotes: [] };
  });
  assert.equal(answer.coverage.totalBytes, 40 * 1024 * 1024 + tail.length);
  assert.equal(f.service.read(source.id, undefined, source.bytes - tail.length).text, tail);
});
