import fs from 'node:fs';
import { loadOrRefreshIndex } from '../index/builder.mjs';
import { readVaultFile } from '../vault-files.mjs';
import { BATCH_TIMEOUT_MS, embeddingDigest } from './openai.mjs';
import { EMBEDDING_INDEX_VERSION, MAX_EMBEDDING_INDEX_BYTES, readEmbeddingIndex, withEmbeddingIndexLock } from './storage.mjs';
import { belongsToNestedVault, ownedPages } from './vault-scope.mjs';

const BATCH_SIZE = 16;
const REINDEX_TIMEOUT_MS = 120000;

export function pageEmbeddingText(file) {
  const metadata = values => Array.isArray(values)
    ? values.slice(0, 12).filter(value => typeof value === 'string').map(value => value.slice(0, 64)).join(', ') : '';
  return [
    `Title: ${file.title.slice(0, 240)}`,
    `Aliases: ${metadata(file.aliases)}`,
    `Tags: ${metadata(file.tags)}`,
    `Excerpt: ${file.excerpt.slice(0, 240)}`,
  ].join('\n').toWellFormed();
}

export function pageEmbeddingHash(file) {
  return embeddingDigest(pageEmbeddingText(file));
}

/** @param {() => {vaultPath: string, options: {cacheDir: string, excludePaths: string[], autoRebuild: boolean}, provider: ReturnType<import('./openai.mjs').getEmbeddingProvider>}} getScope
 * @param {boolean} force @param {AbortSignal | undefined} [signal]
 * @param {(vaultPath: string) => Promise<'allowed' | 'cancelled' | 'confirmation-required'>} [authorize]
 * @param {string[]} [paths] Restrict outgoing projections to the named pages. */
export async function reindexEmbeddings(getScope, force, signal, authorize, paths) {
  signal?.throwIfAborted();
  const initial = getScope();
  const { vaultPath, provider } = initial;
  if (!provider) return { status: 'disabled' };
  const { cacheDir } = initial.options;
  const selected = paths ? new Set(paths) : undefined;
  const excludes = JSON.stringify(initial.options.excludePaths);
  if (authorize) {
    const status = await authorize(vaultPath);
    signal?.throwIfAborted();
    if (status !== 'allowed') return { status };
  }
  const timeout = AbortSignal.timeout(REINDEX_TIMEOUT_MS);
  const taskSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const currentScope = () => {
    taskSignal.throwIfAborted();
    const scope = getScope();
    if (scope.vaultPath !== vaultPath || scope.options.cacheDir !== cacheDir || scope.provider?.id !== provider.id ||
        JSON.stringify(scope.options.excludePaths) !== excludes) throw new Error('Wiki 作用域或向量配置已变化，请重试');
    return scope;
  };
  const snapshot = () => loadOrRefreshIndex(vaultPath, { ...currentScope().options, autoRebuild: true, signal: taskSignal });

  try {
    currentScope();
    return await withEmbeddingIndexLock(vaultPath, cacheDir, async (file, publish) => {
      const index = snapshot();
      const previous = readEmbeddingIndex(vaultPath, file, provider.id, fs.lstatSync(file, { throwIfNoEntry: false }));
      const pages = Object.create(null);
      let size = 1024 + Buffer.byteLength(JSON.stringify(vaultPath));
      const remember = (name, entry) => {
        size += Buffer.byteLength(JSON.stringify(name)) + Buffer.byteLength(JSON.stringify(entry)) + 2;
        if (size > MAX_EMBEDDING_INDEX_BYTES) throw new Error('Wiki 向量缓存超过 128 MiB');
        pages[name] = entry;
      };
      let dimensions = force ? 0 : previous?.dimensions ?? 0;
      let embedded = 0;
      let skipped = 0;
      let batch = [];
      const flush = async () => {
        if (!batch.length) return;
        const scope = currentScope();
        // Do not send a projection of a page removed, redirected, edited, or moved into a nested Vault.
        for (const { name } of batch) {
          if (belongsToNestedVault(vaultPath, name)) throw new Error('页面属于嵌套 Wiki，未发送向量请求');
          readVaultFile(vaultPath, name, 0, index.files[name]);
        }
        const vectors = await scope.provider.embed(batch.map(entry => entry.text), BATCH_TIMEOUT_MS, taskSignal, dimensions || undefined);
        dimensions = vectors[0].length;
        for (const [i, { name, hash }] of batch.entries()) remember(name, { hash, vector: vectors[i] });
        embedded += batch.length;
        batch = [];
      };
      const owned = ownedPages(vaultPath, index.files);
      if (selected && [...selected].some(name => !owned.some(([page]) => page === name))) throw new Error('部分 Wiki 页面无法参与向量维护');
      for (const [name, page] of owned) {
        taskSignal.throwIfAborted();
        const text = pageEmbeddingText(page);
        const hash = embeddingDigest(text);
        const cached = previous?.pages[name];
        if (selected && !selected.has(name)) {
          if (cached?.hash === hash) remember(name, cached);
          continue;
        }
        if (!force && cached?.hash === hash) {
          remember(name, cached);
          skipped++;
        } else {
          batch.push({ name, hash, text });
          if (batch.length === BATCH_SIZE) await flush();
        }
      }
      await flush();
      const current = snapshot();
      const entries = ownedPages(vaultPath, current.files);
      const finalHashes = new Map(entries.map(([name, page]) => [name, pageEmbeddingHash(page)]));
      const expectedPages = selected ? [...selected] : [...finalHashes.keys()];
      if (expectedPages.length !== embedded + skipped || expectedPages.some(name => !pages[name] || pages[name].hash !== finalHashes.get(name)) ||
          Object.entries(pages).some(([name, page]) => page.hash !== finalHashes.get(name))) {
        throw new Error('Wiki 页面在向量重建期间变化，请重试');
      }
      const pruned = Object.keys(previous?.pages ?? {}).filter(name => !Object.hasOwn(pages, name)).length;
      taskSignal.throwIfAborted();
      if (!previous || embedded || pruned || force) {
        publish({ version: EMBEDDING_INDEX_VERSION, vault: vaultPath, provider: provider.id,
          dimensions: Object.keys(pages).length ? dimensions : 0, pages }, taskSignal);
      }
      return { status: 'success', total: expectedPages.length, embedded, skipped, pruned };
    });
  } catch (error) {
    signal?.throwIfAborted();
    if (timeout.aborted) throw new Error('Wiki 向量重建超时，未发布向量');
    throw error;
  }
}
