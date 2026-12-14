import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ensureCacheDir, getIndexPath } from '../index/storage.mjs';
import { readVaultFile } from '../vault-files.mjs';
import { MAX_EMBEDDING_DIMENSIONS, unitVector } from './openai.mjs';

// Bump whenever the on-disk format or page projection changes.
export const EMBEDDING_INDEX_VERSION = 1;
const FILE = 'embeddings.json';
const LOCK = 'embeddings.lock';
export const MAX_EMBEDDING_INDEX_BYTES = 128 * 1024 * 1024;
const DIGEST = /^[0-9a-f]{64}$/;

export function getEmbeddingPath(vaultPath, cacheDir) {
  const file = path.join(path.dirname(getIndexPath(vaultPath, cacheDir)), FILE);
  const relative = path.relative(vaultPath, file);
  if (!relative.startsWith(`..${path.sep}`)) throw new Error('Wiki 向量缓存不能存放在 Vault 内');
  return file;
}

export function parseEmbeddingIndex(content, vaultPath, providerId = undefined) {
  const data = JSON.parse(content);
  if (data?.version !== EMBEDDING_INDEX_VERSION || data.vault !== vaultPath || typeof data.provider !== 'string' ||
      !DIGEST.test(data.provider) || (providerId !== undefined && data.provider !== providerId) ||
      !Number.isInteger(data.dimensions) || data.dimensions < 0 || data.dimensions > MAX_EMBEDDING_DIMENSIONS ||
      !data.pages || typeof data.pages !== 'object' || Array.isArray(data.pages)) return undefined;
  for (const entry of Object.values(data.pages)) {
    if (!entry || typeof entry.hash !== 'string' || !DIGEST.test(entry.hash)) return undefined;
    entry.vector = unitVector(entry.vector, data.dimensions);
  }
  return data;
}

export function readEmbeddingIndex(vaultPath, file, providerId, stat) {
  try {
    if (!stat?.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0 || stat.size > MAX_EMBEDDING_INDEX_BYTES) return undefined;
    const { content, truncated } = readVaultFile(path.dirname(file), FILE, MAX_EMBEDDING_INDEX_BYTES, stat);
    if (truncated) return undefined;
    return parseEmbeddingIndex(content, vaultPath, providerId);
  } catch {
    return undefined;
  }
}

export async function withEmbeddingIndexLock(vaultPath, cacheDir, task) {
  const file = getEmbeddingPath(vaultPath, cacheDir);
  const dir = path.dirname(file);
  ensureCacheDir(vaultPath, cacheDir);
  const dirFd = fs.openSync(dir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  const anchored = `/proc/self/fd/${dirFd}`;
  const lock = path.join(anchored, LOCK);
  try {
    if (fs.realpathSync(anchored) !== dir) throw new Error('Wiki 向量缓存目录发生变化');
    let lockFd;
    try {
      lockFd = fs.openSync(lock, 'wx', 0o600);
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error('已有 Wiki 向量重建任务或残留锁');
      throw error;
    }
    try {
      const destination = path.join(anchored, FILE);
      const assertReplaceable = () => {
        const stat = fs.lstatSync(destination, { throwIfNoEntry: false });
        if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Wiki 向量缓存不是普通文件');
      };
      assertReplaceable();
      return await task(file, (data, signal) => {
        if (fs.realpathSync(anchored) !== dir) throw new Error('Wiki 向量缓存目录发生变化');
        assertReplaceable();
        const json = JSON.stringify(data);
        if (Buffer.byteLength(json) > MAX_EMBEDDING_INDEX_BYTES) throw new Error('Wiki 向量缓存超过 128 MiB');
        const tmp = path.join(anchored, `${FILE}.tmp.${randomUUID()}`);
        const fd = fs.openSync(tmp, 'wx', 0o600);
        try {
          try {
            fs.writeFileSync(fd, json, 'utf8');
          } finally {
            fs.closeSync(fd);
          }
          signal?.throwIfAborted();
          fs.renameSync(tmp, destination);
        } catch (error) {
          fs.rmSync(tmp, { force: true });
          throw error;
        }
      });
    } finally {
      fs.closeSync(lockFd);
      fs.rmSync(lock, { force: true });
    }
  } finally {
    fs.closeSync(dirFd);
  }
}
