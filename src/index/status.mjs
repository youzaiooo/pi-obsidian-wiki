import fs from 'node:fs';
import path from 'node:path';
import { getAgentIndexCacheDir, getIndexPath, validateIndex } from './storage.mjs';
import { getEmbeddingDestination } from '../embeddings/openai.mjs';
import { getEmbeddingPath, MAX_EMBEDDING_INDEX_BYTES, parseEmbeddingIndex } from '../embeddings/storage.mjs';
import { normalizeVaultPath, readVaultFile } from '../vault-files.mjs';

const MAX_LEXICAL_BYTES = 64 * 1024 * 1024;
const validPageKey = name => {
  try {
    return normalizeVaultPath(name).endsWith('.md');
  } catch {
    return false;
  }
};

function inspectSnapshot(agentRoot, file, maxBytes, privateFile, parse) {
  const dir = path.dirname(file);
  let stat;
  try {
    // A missing snapshot is different from one reached through a redirected parent or from a read failure.
    const relative = path.relative(agentRoot, file);
    let current = agentRoot;
    const parts = relative.split(path.sep);
    for (const part of parts.slice(0, -1)) {
      current = path.join(current, part);
      const parent = fs.lstatSync(current, { throwIfNoEntry: false });
      if (!parent) return { state: 'missing' };
      if (!parent.isDirectory()) return { state: 'unreadable', reason: 'unsafe-path' };
    }
    stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return { state: 'missing' };
    if (!stat.isFile() || stat.nlink !== 1 || (privateFile && (stat.mode & 0o077) !== 0)) {
      return { state: 'unreadable', reason: 'unsafe-path-or-mode' };
    }
    if (stat.size > maxBytes) return { state: 'unknown', reason: 'inspection-limit' };
  } catch (error) {
    return { state: 'unreadable', reason: readFailure(error) };
  }
  let content;
  try {
    const read = readVaultFile(dir, path.basename(file), maxBytes, stat);
    if (read.truncated) return { state: 'unknown', reason: 'inspection-limit' };
    content = read.content;
  } catch (error) {
    return { state: 'unreadable', reason: readFailure(error) };
  }
  try {
    return parse(content, stat) ?? { state: 'invalid', reason: 'invalid-format-or-vault' };
  } catch (error) {
    return { state: 'invalid', reason: error instanceof SyntaxError ? 'invalid-json' : 'invalid-format-or-vault' };
  }
}

function readFailure(error) {
  return error?.code === 'EACCES' || error?.code === 'EPERM' ? 'permission-denied' : 'read-failed-or-changed';
}

/** Inspect only saved metadata; never walk pages, refresh an index or instantiate a provider. */
export function inspectWikiStatus(vaultRoot, agentRoot, config, signal) {
  signal?.throwIfAborted();
  const cacheDir = getAgentIndexCacheDir(agentRoot);
  const lexicalFile = getIndexPath(vaultRoot, cacheDir);
  const lexical = inspectSnapshot(agentRoot, lexicalFile, MAX_LEXICAL_BYTES, false, (content, stat) => {
    const index = JSON.parse(content);
    if (!validateIndex(index, vaultRoot).valid) return undefined;
    const pages = Object.entries(index.files);
    if (pages.some(([name, page]) => !validPageKey(name) || !Number.isInteger(page.size) || page.size < 0) ||
        Object.entries(index.graph.inbound).some(([name, sources]) => !validPageKey(name) || !sources.every(validPageKey)) ||
        typeof index.builtAt !== 'string' || !Number.isFinite(Date.parse(index.builtAt))) {
      // The status report checks more than the Phase 1 consumer; this is not by itself proof that search cannot load it.
      return { state: 'invalid', reason: 'invalid-snapshot-metadata' };
    }
    return { state: 'valid', pages: pages.length, builtAt: new Date(index.builtAt).toISOString(), bytes: stat.size };
  });
  signal?.throwIfAborted();
  const semantic = config.semantic;
  const destination = getEmbeddingDestination(vaultRoot, semantic);
  let vector;
  try {
    const file = getEmbeddingPath(vaultRoot, cacheDir);
    vector = inspectSnapshot(agentRoot, file, MAX_EMBEDDING_INDEX_BYTES, true, (content, stat) => {
      const snapshot = parseEmbeddingIndex(content, vaultRoot);
      if (!snapshot || Object.keys(snapshot.pages).some(name => !validPageKey(name))) return undefined;
      return {
        state: 'valid', pages: Object.keys(snapshot.pages).length, dimensions: snapshot.dimensions,
        modifiedAt: stat.mtime.toISOString(), bytes: stat.size,
        compatibility: !destination ? 'unknown' : snapshot.provider === destination.id ? 'matches-destination' : 'different-destination',
      };
    });
  } catch {
    vector = { state: 'unreadable', reason: 'vector-cache-not-outside-vault' };
  }
  signal?.throwIfAborted();
  const lexicalLoadBlocked = lexical.state === 'missing' ||
    (lexical.state === 'invalid' && lexical.reason !== 'invalid-snapshot-metadata') ||
    (lexical.state === 'unreadable' && lexical.reason !== 'read-failed-or-changed');
  return {
    status: 'success', indexDirectory: path.dirname(lexicalFile),
    lexical: { ...lexical, freshness: 'unknown', scope: 'lexical-includes-nested-vaults' },
    vector: { ...vector, coverage: 'unknown', scope: 'current-vault-excludes-nested-vaults' },
    semantic: {
      enabled: semantic.enabled, weight: semantic.weight, destination: destination ? 'configured-authorized' : 'not-available',
      queryAvailability: !destination || semantic.weight === 0 || vector.state === 'missing' || vector.state === 'invalid' ||
        vector.state === 'unreadable' || (vector.state === 'valid' && (!vector.pages || vector.compatibility === 'different-destination')) ||
        (config.index?.autoRebuild === false && lexicalLoadBlocked)
        ? 'unavailable' : 'unknown',
      connectivity: 'unknown', automatic: 'lexical-only',
    },
  };
}
