import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { setImmediate as yieldImmediate } from 'node:timers/promises';
import { parseMarkdown } from './parser.mjs';
import { loadIndex, createEmptyIndex, writeIndex } from './storage.mjs';
import { belongsToNestedVault, isNestedVaultRoot, normalizeVaultPath, pageIsExcluded, readVaultFile, sameFile } from '../vault-files.mjs';

const MAX_NOTE_BYTES = 4 * 1024 * 1024;
const DIAGNOSTIC_DIRECTORY_BATCH = 32;
const MAX_REINDEX_PAGES = 5000;
const MAX_REINDEX_DIRECTORIES = 20000;
const MAX_REINDEX_ENTRIES = 100000;
const MAX_REINDEX_BYTES = 64 * 1024 * 1024;

function* streamDirectory(dir) {
  const open = fs.opendirSync(dir, { bufferSize: DIAGNOSTIC_DIRECTORY_BATCH });
  try {
    for (let entry; (entry = open.readSync()) !== null;) yield entry;
  } finally {
    open.closeSync();
  }
}

function checkWalkDirectory(root, relativeDir, dir, diagnostics, resumed = false) {
  if (fs.realpathSync(dir) !== dir) throw new Error('库目录在扫描时发生变化');
  if (!diagnostics || !relativeDir) return false;
  const scopeChanged = () => Object.assign(new Error('Wiki lint 扫描期间库范围发生变化'), { code: 'SCOPE_CHANGED' });
  if (belongsToNestedVault(root, relativeDir)) throw scopeChanged();
  const nested = isNestedVaultRoot(dir);
  if (resumed && nested) throw scopeChanged();
  return nested;
}

/** Diagnostic scans stream bounded batches and prune independent Vaults. Lexical scans do not. */
export function* walkVaultMarkdown(root, excludePaths, signal, maxEntries = undefined, pruneNested = true) {
  const diagnostics = maxEntries !== undefined;
  const pending = [''];
  let entries = 0;
  while (pending.length) {
    signal?.throwIfAborted();
    const relativeDir = pending.pop();
    const dir = path.join(root, relativeDir);
    if (checkWalkDirectory(root, relativeDir, dir, diagnostics && pruneNested)) {
      yield { kind: 'nested', path: relativeDir };
      continue;
    }
    const children = diagnostics ? streamDirectory(dir) : fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of children) {
      if (diagnostics) {
        if (++entries > maxEntries) throw Object.assign(new Error('超过 Wiki lint 目录条目上限'), { code: 'SCAN_LIMIT' });
        if (entries % DIAGNOSTIC_DIRECTORY_BATCH === 0) {
          yield { kind: 'checkpoint' };
          signal?.throwIfAborted();
          // The caller yielded to the event loop with this directory still open.
          checkWalkDirectory(root, relativeDir, dir, diagnostics && pruneNested, true);
        }
      }
      const relativePath = relativeDir ? relativeDir + '/' + entry.name : entry.name;
      if (pageIsExcluded(relativePath, excludePaths)) continue;
      if (entry.isDirectory()) {
        normalizeVaultPath(relativePath);
        pending.push(relativePath);
        if (diagnostics) yield { kind: 'directory', path: relativePath };
      } else if (entry.isFile() && relativePath.endsWith('.md')) {
        normalizeVaultPath(relativePath);
        const stat = fs.lstatSync(path.join(root, relativePath));
        if (stat.isFile() && stat.nlink === 1) yield { kind: 'page', path: relativePath, stat };
      }
    }
  }
}

function walkVault(root, excludePaths, signal) {
  const files = new Map();
  for (const entry of walkVaultMarkdown(root, excludePaths, signal)) files.set(entry.path, entry.stat);
  return files;
}

async function walkReindexVault(root, excludePaths, signal, onProgress) {
  const files = new Map();
  let entries = 0;
  let directories = 0;
  let bytes = 0;
  for (const entry of walkVaultMarkdown(root, excludePaths, signal, MAX_REINDEX_ENTRIES, false)) {
    if (entry.kind === 'checkpoint') {
      onProgress?.({ phase: 'scanning', pages: files.size, directories });
      await yieldImmediate();
      signal?.throwIfAborted();
    } else if (entry.kind === 'directory') {
      if (++directories > MAX_REINDEX_DIRECTORIES) throw Object.assign(new Error('超过 Wiki 重建目录上限'), { code: 'SCAN_LIMIT' });
    } else if (entry.kind === 'page') {
      if (files.size >= MAX_REINDEX_PAGES || (bytes += entry.stat.size) > MAX_REINDEX_BYTES) {
        throw Object.assign(new Error('超过 Wiki 重建页数或字节上限'), { code: 'SCAN_LIMIT' });
      }
      files.set(entry.path, entry.stat);
    } else if (entry.kind === 'nested') {
      // Lexical index scope intentionally includes nested vaults, matching existing search behavior.
    }
    entries++;
  }
  signal?.throwIfAborted();
  onProgress?.({ phase: 'scanning', pages: files.size, directories, entries });
  return files;
}

/** Explicit maintenance rebuild. The prior snapshot remains readable until atomic publication. */
export async function reindexIndex(vaultPath, options = {}) {
  const { cacheDir, excludePaths = [], force = false, signal, onProgress } = options;
  signal?.throwIfAborted();
  const { index: previous, valid: previousValid } = loadIndex(vaultPath, cacheDir);
  const root = fs.realpathSync(vaultPath);
  const files = await walkReindexVault(root, excludePaths, signal, onProgress);
  const index = createEmptyIndex(vaultPath);
  const counts = { added: 0, updated: 0, reused: 0, removed: 0 };
  const priorFiles = previous?.files ?? {};
  counts.removed = Object.keys(priorFiles).filter(name => !files.has(name)).length;
  let completed = 0;
  const sorted = [...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  for (const [relativePath, stat] of sorted) {
    signal?.throwIfAborted();
    const cached = previous?.files[relativePath];
    const reusable = !force && cached && sameFile(cached, stat);
    if (reusable) {
      index.files[relativePath] = cached;
      counts.reused++;
    } else {
      index.files[relativePath] = indexFile(root, relativePath, stat);
      if (!cached || !previousValid) counts.added++;
      else counts.updated++;
    }
    completed++;
    onProgress?.({ phase: 'indexing', completed, total: files.size, path: relativePath, ...counts });
    if (completed % 32 === 0) {
      await yieldImmediate();
      signal?.throwIfAborted();
    }
  }
  index.graph = buildGraph(index.files);
  signal?.throwIfAborted();
  onProgress?.({ phase: 'publishing', completed: files.size, total: files.size, ...counts });
  writeIndex(vaultPath, index, cacheDir);
  return { index, counts, full: force || !previousValid };
}

export function readIndexMarkdown(root, relativePath, stat) {
  const result = readVaultFile(root, relativePath, MAX_NOTE_BYTES, stat);
  if (result.truncated) throw Object.assign(new Error('页面超过 4 MiB 索引上限: ' + relativePath), { code: 'NOTE_TOO_LARGE' });
  return result;
}

function indexFile(root, relativePath, stat) {
  const { content, data } = readIndexMarkdown(root, relativePath, stat);
  const parsed = parseMarkdown(content, relativePath);
  return {
    dev: stat.dev, ino: stat.ino, ctimeMs: stat.ctimeMs, mtimeMs: stat.mtimeMs, size: stat.size,
    hash: 'sha256:' + crypto.createHash('sha256').update(data).digest('hex').slice(0, 16),
    title: parsed.title,
    tags: parsed.tags,
    aliases: parsed.aliases,
    headings: parsed.headings.map(heading => heading.text),
    linksOut: parsed.wikiLinks.map(link => link.target.replace(/\.md$/, '')),
    sources: parsed.sources,
    excerpt: parsed.excerpt,
  };
}

function buildGraph(files) {
  const nameMap = new Map();
  const inbound = {};
  for (const relativePath of Object.keys(files)) {
    const name = path.posix.basename(relativePath, '.md');
    const paths = nameMap.get(name) ?? [];
    paths.push(relativePath);
    nameMap.set(name, paths);
  }
  for (const [sourcePath, file] of Object.entries(files)) {
    for (const target of new Set(file.linksOut)) {
      const exact = target.includes('/') && Object.hasOwn(files, `${target}.md`) ? `${target}.md` : undefined;
      const matches = exact ? [exact] : nameMap.get(target);
      if (matches?.length === 1) (inbound[matches[0]] ??= []).push(sourcePath);
    }
  }
  return { inbound };
}

function assembleIndex(vaultPath, root, files, previous, { onProgress, signal }) {
  const index = createEmptyIndex(vaultPath);
  let processed = 0;
  for (const [relativePath, stat] of [...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    signal?.throwIfAborted();
    onProgress?.(++processed, files.size, relativePath);
    const cached = previous?.files[relativePath];
    index.files[relativePath] = cached && sameFile(cached, stat) ? cached : indexFile(root, relativePath, stat);
  }
  index.graph = buildGraph(index.files);
  return index;
}

export function buildIndex(vaultPath, options = {}) {
  const root = fs.realpathSync(vaultPath);
  const previous = options.forceRebuild ? null : loadIndex(vaultPath, options.cacheDir).index;
  const files = walkVault(root, options.excludePaths ?? [], options.signal);
  return assembleIndex(vaultPath, root, files, previous, options);
}

export function buildAndSaveIndex(vaultPath, options = {}) {
  const index = buildIndex(vaultPath, options);
  options.signal?.throwIfAborted();
  writeIndex(vaultPath, index, options.cacheDir);
  return index;
}

/** Both explicit search and auto-recall consume this same snapshot. */
export function loadOrRefreshIndex(vaultPath, options = {}) {
  const { cacheDir, excludePaths = [], autoRebuild = true, signal } = options;
  signal?.throwIfAborted();
  const { index: previous } = loadIndex(vaultPath, cacheDir);
  const root = fs.realpathSync(vaultPath);
  const files = walkVault(root, excludePaths, signal);
  if (previous && files.size === Object.keys(previous.files).length &&
      [...files].every(([name, stat]) => previous.files[name] && sameFile(previous.files[name], stat))) {
    return previous;
  }
  if (!autoRebuild) throw new Error('索引缺失、损坏或过期，且 index.autoRebuild 已关闭');
  const index = assembleIndex(vaultPath, root, files, previous, options);
  signal?.throwIfAborted();
  writeIndex(vaultPath, index, cacheDir);
  return index;
}
