import fs from 'node:fs';
import { loadOrRefreshIndex } from '../index/builder.mjs';
import { searchIndex } from '../search/recall.mjs';
import { sameFile } from '../vault-files.mjs';
import { embeddingDigest, QUERY_TIMEOUT_MS } from './openai.mjs';
import { pageEmbeddingHash } from './reindex.mjs';
import { belongsToNestedVault } from './vault-scope.mjs';
import { getEmbeddingPath, readEmbeddingIndex } from './storage.mjs';

const MAX_QUERY_LENGTH = 4096;
const MAX_CACHED_QUERIES = 128;

function freshEntry(snapshot, name, page, vaultPath) {
  const entry = snapshot?.pages[name];
  return entry && entry.hash === pageEmbeddingHash(page) && !belongsToNestedVault(vaultPath, name) ? entry : undefined;
}

function similarities(vaultPath, snapshot, index, queryVector) {
  const scores = new Map();
  for (const [name, page] of Object.entries(index.files)) {
    const entry = freshEntry(snapshot, name, page, vaultPath);
    if (!entry) continue;
    let dot = 0;
    for (let i = 0; i < queryVector.length; i++) dot += queryVector[i] * entry.vector[i];
    scores.set(name, Math.min(1, Math.max(-1, dot)));
  }
  return scores;
}

/** @typedef {{vaultPath: string, options: {cacheDir: string, excludePaths: string[], autoRebuild: boolean}, provider: ReturnType<import('./openai.mjs').getEmbeddingProvider>, semantic: {weight: number, minCosine: number}}} SearchScope */

/** In-memory state belongs to the extension instance; disk names are scoped to canonical agentDir and Vault. */
export function createEmbeddingSearch() {
  let cachedSnapshot;
  const queries = new Map();
  function readSnapshot({ vaultPath, options, provider }) {
    try {
      const file = getEmbeddingPath(vaultPath, options.cacheDir);
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0) return undefined;
      if (cachedSnapshot?.file === file && cachedSnapshot.providerId === provider.id && sameFile(cachedSnapshot.stat, stat)) {
        return cachedSnapshot;
      }
      const data = readEmbeddingIndex(vaultPath, file, provider.id, stat);
      cachedSnapshot = { file, stat, providerId: provider.id, data };
      return cachedSnapshot;
    } catch {
      return undefined;
    }
  }

  /** @param {SearchScope} initial @param {() => SearchScope} getScope
   * @param {string} query @param {{ limit?: number, minScore?: number, signal?: AbortSignal }} searchOptions */
  const search = async function(initial, getScope, query, searchOptions) {
    const { signal } = searchOptions;
    const refreshIndex = scope => loadOrRefreshIndex(scope.vaultPath, { ...scope.options, signal });
    let scope = initial;
    let index = refreshIndex(scope);
    const input = query.normalize('NFKC').trim().slice(0, MAX_QUERY_LENGTH).toWellFormed();
    let scores;
    if (scope.provider && scope.semantic.weight > 0 && input) {
      const snapshot = readSnapshot(scope);
      const data = snapshot?.data;
      if (data?.dimensions && Object.entries(index.files).some(([name, page]) => freshEntry(data, name, page, scope.vaultPath))) {
        const { stat } = snapshot;
        const key = embeddingDigest(JSON.stringify([snapshot.file, scope.provider.id, stat.dev, stat.ino, stat.ctimeMs,
          data.dimensions, input]));
        let vector = queries.get(key);
        if (vector) {
          queries.delete(key);
          queries.set(key, vector);
        } else {
          try {
            [vector] = await scope.provider.embed([input], QUERY_TIMEOUT_MS, signal, data.dimensions);
          } catch {
            signal?.throwIfAborted();
          }
          // A page, its exclusions, or the active provider may change while the query is in flight.
          scope = getScope();
          index = refreshIndex(scope);
          const current = vector && scope.provider && scope.semantic.weight > 0 && readSnapshot(scope);
          if (!current || current.file !== snapshot.file || current.providerId !== snapshot.providerId ||
              !sameFile(current.stat, snapshot.stat)) vector = undefined;
          if (vector) {
            queries.set(key, vector);
            if (queries.size > MAX_CACHED_QUERIES) queries.delete(queries.keys().next().value);
          }
        }
        if (vector) scores = similarities(scope.vaultPath, data, index, vector);
      }
    }
    return searchIndex(scope.vaultPath, index, query, searchOptions,
      scores && { scores, ...scope.semantic });
  };
  return search;
}
