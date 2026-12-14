import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { getEmbeddingProvider } from '../src/embeddings/openai.mjs';
import { reindexEmbeddings } from '../src/embeddings/reindex.mjs';
import { createEmbeddingSearch } from '../src/embeddings/search.mjs';
import { getEmbeddingPath } from '../src/embeddings/storage.mjs';
import { search as lexicalSearch } from '../src/search/recall.mjs';

const envFor = vaultPath => ({
  PI_WIKI_EMBEDDINGS_VAULT: vaultPath,
  PI_WIKI_EMBEDDINGS_BASE_URL: 'http://127.0.0.1:65432/v1',
  PI_WIKI_EMBEDDINGS_API_KEY: 'fixture-only',
});

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-embeddings-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const vaultPath = path.join(dir, 'vault');
  const options = { cacheDir: path.join(dir, 'agent'), excludePaths: [], autoRebuild: true };
  const semantic = { enabled: true, embedder: 'openai:fixture', weight: 0.5, minCosine: 0.2 };
  const env = envFor(vaultPath);
  const scope = () => ({ vaultPath, options, semantic, provider: getEmbeddingProvider(vaultPath, semantic, env) });
  fs.mkdirSync(vaultPath);
  const put = (name, text) => fs.writeFileSync(path.join(vaultPath, name), text);
  const query = createEmbeddingSearch();
  const search = (text, settings = {}) => query(scope(), scope, text, settings);
  const file = getEmbeddingPath(vaultPath, options.cacheDir);
  return { vaultPath, options, semantic, env, scope, put, search, file };
}

function fakeProvider(t, respond) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:65432\/v[12]\/embeddings$/);
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, 'Bearer fixture-only');
    const body = JSON.parse(request.body);
    assert.equal(body.encoding_format, 'float');
    calls.push(body);
    return respond(body, request.signal);
  });
  return calls;
}

const response = vectors => Response.json({ data: vectors.map((embedding, index) => ({ index, embedding })).reverse() });
const pageVector = text => text.includes('Polar ice') ? [5, 0, 0] : text.includes('Fog ridge') ? [0.1, 1, 0] : [0, 1, 0];

test('embedding search fuses non-lexical candidates before filtering, caches queries and preserves lexical fallback', async t => {
  const f = fixture(t);
  f.put('glacier.md', '---\naliases: [cryosphere]\nsources: [do-not-send-source]\n---\n# Polar ice\n\nFrozen reserve.\n\n```\ndo-not-send-code\n```\n' + 'A'.repeat(500) + 'do-not-send-tail');
  f.put('ridge.md', '# Fog ridge');
  f.put('weather.md', '# Alpine weather');
  let invalid;
  const calls = fakeProvider(t, ({ input }) => response(input.map(text => text.startsWith('Title:') ? pageVector(text) : invalid ?? [1, 0, 0])));
  const expectLexical = async text => assert.deepEqual(await f.search(text), await lexicalSearch(f.vaultPath, text, f.options));
  await expectLexical('cryosphere');
  assert.equal(calls.length, 0);
  const result = await reindexEmbeddings(f.scope, false);
  assert.deepEqual(result, { status: 'success', total: 3, embedded: 3, skipped: 0, pruned: 0 });
  assert.equal(calls.length, 1);
  const serializedRequest = JSON.stringify(calls[0]);
  assert.match(serializedRequest, /cryosphere/);
  assert.doesNotMatch(serializedRequest, /do-not-send|glacier\.md|fixture-only/);
  assert.equal(fs.statSync(f.file).mode & 0o777, 0o600);
  assert.doesNotMatch(fs.readFileSync(f.file, 'utf8'), /cryosphere|fixture-only|127\.0\.0\.1/);

  for (const text of ['cryosphere', 'glacial refuge']) {
    assert.equal((await lexicalSearch(f.vaultPath, text, f.options)).totalMatches, 0);
    assert.deepEqual((await f.search(text, { minScore: 5, limit: 1 })).results.map(r => r.path), ['glacier.md']);
  }
  assert.equal((await f.search('ｃｒｙｏｓｐｈｅｒｅ')).totalMatches, 1, 'sub-threshold semantic-only candidate excluded');
  assert.equal(calls.length, 3, 'normalized query is cached');
  assert.equal((await f.search('weather', { limit: 1 })).results[0].path, 'weather.md', 'strong lexical match is not discarded');
  assert.equal((await f.search('cryosphere', { minScore: 7 })).totalMatches, 0);

  for (const bad of [[0, 0, 0], [1, 0], [1, null, 0], []]) {
    invalid = bad;
    await expectLexical('Alpine glacier');
  }
  assert.equal(calls.length, 8, 'invalid vectors are not cached');
  f.semantic.weight = 0;
  await expectLexical('weather');
  await expectLexical('  ');
  f.semantic.enabled = false;
  await expectLexical('weather');
  assert.deepEqual(await reindexEmbeddings(f.scope, true), { status: 'disabled' });
  f.semantic.enabled = true;
  f.semantic.weight = 0.5;
  f.env.PI_WIKI_EMBEDDINGS_BASE_URL = 'http://127.0.0.1:65432/v2';
  await expectLexical('cryosphere');
  f.env.PI_WIKI_EMBEDDINGS_VAULT = f.vaultPath + '/other';
  await expectLexical('weather');
  assert.equal(calls.length, 8);
});

test('reindexEmbeddings reuses projections, filters stale pages and rebuilds for model, format and force', async t => {
  const f = fixture(t);
  f.put('one.md', '# Polar ice\n\n' + 'f'.repeat(350) + 'old-tail');
  f.put('two.md', '# Fog ridge');
  f.put('three.md', '# Weather');
  const calls = fakeProvider(t, ({ input }) => response(input.map(text => text.startsWith('Title:') ? pageVector(text) : [1, 0, 0])));
  await reindexEmbeddings(f.scope, false);
  const first = fs.readFileSync(f.file, 'utf8');
  f.put('one.md', '# Polar ice\n\n' + 'f'.repeat(350) + 'new-tail');
  assert.deepEqual(await reindexEmbeddings(f.scope, false), { status: 'success', total: 3, embedded: 0, skipped: 3, pruned: 0 });
  assert.equal(fs.readFileSync(f.file, 'utf8'), first);
  assert.equal(calls.length, 1);
  assert.equal((await f.search('paraphrase')).results[0].path, 'one.md');
  f.put('one.md', '# Different');
  fs.unlinkSync(path.join(f.vaultPath, 'two.md'));
  f.options.excludePaths = ['three.md'];
  f.put('new.md', '# Polar ice');
  assert.equal((await f.search('paraphrase')).totalMatches, 0, 'no fresh vectors, even for a cached query');
  assert.equal(calls.length, 2);
  assert.deepEqual(await reindexEmbeddings(f.scope, false), { status: 'success', total: 2, embedded: 2, skipped: 0, pruned: 2 });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(f.file, 'utf8')).pages), ['new.md', 'one.md']);
  assert.equal((await f.search('paraphrase')).results[0].path, 'new.md');
  f.semantic.embedder = 'openai:second-model';
  const beforeSwitch = calls.length;
  assert.equal((await f.search('paraphrase')).totalMatches, 0);
  assert.equal(calls.length, beforeSwitch);
  assert.equal((await reindexEmbeddings(f.scope, false)).embedded, 2);
  assert.equal(calls.at(-1).model, 'second-model');
  const snapshot = JSON.parse(fs.readFileSync(f.file, 'utf8'));
  fs.writeFileSync(f.file, JSON.stringify({ ...snapshot, version: -1 }));
  assert.equal((await f.search('paraphrase')).totalMatches, 0);
  assert.equal((await reindexEmbeddings(f.scope, false)).embedded, 2);
  fs.writeFileSync(f.file, JSON.stringify({ ...snapshot, pages: { 'new.md': { ...snapshot.pages['new.md'], vector: [0, 0, 0] } } }));
  assert.equal((await f.search('paraphrase')).totalMatches, 0);
  assert.equal((await reindexEmbeddings(f.scope, true)).embedded, 2);
  assert.deepEqual(fs.readdirSync(f.vaultPath).sort(), ['new.md', 'one.md', 'three.md']);
});

test('reindexEmbeddings does not publish on a failed batch, racing writer, cancellation or changed page', async t => {
  const f = fixture(t);
  for (let i = 0; i < 17; i++) f.put(`p${String(i).padStart(2, '0')}.md`, '# Polar ice');
  let respond = ({ input }) => response(input.map(pageVector));
  const calls = fakeProvider(t, (...args) => respond(...args));
  assert.equal((await reindexEmbeddings(f.scope, false)).embedded, 17);
  assert.deepEqual(calls.map(call => call.input.length), [16, 1]);
  const previous = fs.readFileSync(f.file, 'utf8');
  respond = ({ input }) => input.length === 1 ? Response.json({ data: [{ index: 3, embedding: [1, 0, 0] }] }) : response(input.map(pageVector));
  await assert.rejects(reindexEmbeddings(f.scope, true), /响应无效/);
  assert.equal(fs.readFileSync(f.file, 'utf8'), previous);

  let started;
  const waiting = new Promise(resolve => { started = resolve; });
  respond = async (_body, signal) => {
    started();
    await delay(10000, undefined, { signal });
  };
  const aborter = new AbortController();
  const pending = reindexEmbeddings(f.scope, true, aborter.signal);
  await waiting;
  await assert.rejects(reindexEmbeddings(f.scope, true), /已有 Wiki 向量重建/);
  aborter.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(fs.readFileSync(f.file, 'utf8'), previous);

  respond = ({ input }) => {
    f.put('p00.md', '# Changed while embedding');
    return response(input.map(pageVector));
  };
  await assert.rejects(reindexEmbeddings(f.scope, true), /页面在向量重建期间变化/);
  assert.equal(fs.readFileSync(f.file, 'utf8'), previous);
  assert.deepEqual(fs.readdirSync(path.dirname(f.file)).sort(), ['embeddings.json', 'index.json']);
  assert.ok(!(await f.search('paraphrase')).results.some(page => page.path === 'p00.md'));
});


test('nested Vault pages never enter a parent embedding request or stale semantic result', async t => {
  const f = fixture(t);
  f.put('owned.md', '# Polar ice');
  const nested = path.join(f.vaultPath, 'inner');
  fs.mkdirSync(path.join(nested, '.pi-wiki'), { recursive: true });
  f.put('inner/nested.md', '# Nested secret marker');
  const calls = fakeProvider(t, ({ input }) => response(input.map(() => [1, 0, 0])));
  const result = await reindexEmbeddings(f.scope, false);
  assert.equal(result.total, 1);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(JSON.stringify(calls[0]), /Nested secret marker|nested\.md/);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(f.file, 'utf8')).pages), ['owned.md']);

  const late = path.join(f.vaultPath, 'late');
  fs.mkdirSync(late);
  f.put('late/page.md', '# Late private marker');
  await reindexEmbeddings(f.scope, true);
  assert.ok((await f.search('unrelated')).results.some(result => result.path === 'late/page.md'));
  fs.mkdirSync(path.join(late, '.pi-wiki'));
  assert.deepEqual((await f.search('unrelated')).results.map(result => result.path), ['owned.md']);
  fs.unlinkSync(path.join(f.vaultPath, 'owned.md'));
  const before = calls.length;
  assert.equal((await f.search('another unrelated query')).totalMatches, 0);
  assert.equal(calls.length, before, 'a sidecar with only nested pages cannot trigger a request');
  const cleaned = await reindexEmbeddings(f.scope, false);
  assert.equal(cleaned.total, 0);
  assert.equal(cleaned.pruned, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file, 'utf8')).pages, {});
});

test('reindex checks new nested Vault markers before later batches and before publish', async t => {
  const f = fixture(t);
  for (let i = 0; i < 16; i++) f.put(`p${i}.md`, '# Outer');
  const dir = path.join(f.vaultPath, 'z');
  fs.mkdirSync(dir);
  const marker = path.join(dir, '.pi-wiki');
  f.put('z/page.md', '# Future nested marker');
  let mark;
  const calls = fakeProvider(t, ({ input }) => {
    if (input.length === mark) fs.mkdirSync(marker);
    return response(input.map(() => [1, 0, 0]));
  });
  await reindexEmbeddings(f.scope, false);
  const previous = fs.readFileSync(f.file, 'utf8');
  mark = 16;
  const first = calls.length;
  await assert.rejects(reindexEmbeddings(f.scope, true), /属于嵌套 Wiki/);
  assert.deepEqual(calls.slice(first).map(call => call.input.length), [16]);
  assert.equal(fs.readFileSync(f.file, 'utf8'), previous);
  fs.rmdirSync(marker);
  mark = 1;
  await assert.rejects(reindexEmbeddings(f.scope, true), /页面在向量重建期间变化/);
  assert.equal(fs.readFileSync(f.file, 'utf8'), previous);
});

test('queries respect timeouts and cancellation, and recheck exclusion changes during requests', async t => {
  const f = fixture(t);
  f.put('old.md', '# Polar ice');
  const calls = fakeProvider(t, async ({ input }, signal) => {
    if (input[0] === 'timeout' || input[0] === 'cancel') await delay(10000, undefined, { signal });
    if (input[0] === 'exclude') f.options.excludePaths = ['old.md'];
    return response(input.map(() => [1, 0, 0]));
  });
  await reindexEmbeddings(f.scope, false);
  assert.deepEqual(await f.search('timeout'), await lexicalSearch(f.vaultPath, 'timeout', f.options));
  const aborter = new AbortController();
  const work = f.search('cancel', { signal: aborter.signal });
  aborter.abort();
  await assert.rejects(work, { name: 'AbortError' });
  assert.equal((await f.search('exclude')).pageCount, 0);
  assert.equal(calls.length, 4);
  await f.search('uncached but no index candidates');
  assert.equal(calls.length, 4);
});

test('OpenAI-compatible provider supports keyless loopback, rejects unsafe URLs and times out while reading the body', async t => {
  const semantic = { enabled: true, embedder: 'openai:fixture' };
  const vault = '/synthetic-vault';
  const env = envFor(vault);
  delete env.PI_WIKI_EMBEDDINGS_API_KEY;
  for (const url of ['http://nonloopback.invalid/v1', 'https://user:pw@example.invalid/v1', 'https://example.invalid/v1?k=1']) {
    assert.equal(getEmbeddingProvider(vault, semantic, { ...env, PI_WIKI_EMBEDDINGS_BASE_URL: url }), undefined);
  }
  let requestSeen = false;
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, 'http://127.0.0.1:65432/v1/embeddings');
    assert.equal(request.headers.Authorization, undefined);
    requestSeen = true;
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"data":'));
        request.signal.addEventListener('abort', () => controller.error(request.signal.reason), { once: true });
      },
    }));
  });
  const keepAlive = setTimeout(() => {}, 3000);
  try {
    const provider = getEmbeddingProvider(vault, semantic, env);
    await assert.rejects(provider.embed(['query'], 35), /请求超时/);
    assert.equal(requestSeen, true);
  } finally {
    clearTimeout(keepAlive);
  }
});
