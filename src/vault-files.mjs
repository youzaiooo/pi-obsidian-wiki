import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

const EXCLUDED_NAMES = new Set(['raw', '@eaDir', '#recycle', 'node_modules']);
export const MAX_PAGE_BYTES = 64 * 1024;

export function normalizeVaultPath(relativePath) {
  if (typeof relativePath !== 'string' || path.posix.isAbsolute(relativePath) ||
      path.win32.isAbsolute(relativePath) || /[\\\0]/u.test(relativePath) ||
      relativePath.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('需要库内相对路径');
  }
  return relativePath;
}

export function pageIsExcluded(relativePath, excludePaths = []) {
  return relativePath.split('/').some(part => part.startsWith('.') || EXCLUDED_NAMES.has(part)) ||
    excludePaths.some(exclude => relativePath === exclude || relativePath.startsWith(exclude + '/'));
}

export function isNestedVaultRoot(directory) {
  return fs.lstatSync(path.join(directory, '.pi-wiki'), { throwIfNoEntry: false })?.isDirectory() ?? false;
}

export function belongsToNestedVault(vaultPath, relativePath) {
  let directory = vaultPath;
  for (const part of relativePath.split('/').slice(0, -1)) {
    directory = path.join(directory, part);
    if (isNestedVaultRoot(directory)) return true;
  }
  return false;
}

export function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

/** Open a checked regular file on Linux. The caller owns the descriptor. */
export function openVaultFile(root, relativePath, expected = undefined) {
  normalizeVaultPath(relativePath);
  const file = path.join(root, relativePath);
  // Checking every parent also rejects a stable in-vault symlink to another page.
  for (let parent = path.dirname(file); parent !== root; parent = path.dirname(parent)) {
    if (!fs.lstatSync(parent).isDirectory()) throw new Error('拒绝读取链接目录');
  }
  const before = fs.lstatSync(file);
  if (!before.isFile() || before.nlink !== 1) throw new Error('仅可读取普通文件，且拒绝硬链接');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || !sameFile(before, stat) ||
        (expected && !sameFile(expected, stat)) || fs.realpathSync(`/proc/self/fd/${fd}`) !== file) {
      throw new Error('文件路径或状态在读取时发生变化');
    }
    const check = () => {
      if (!sameFile(stat, fs.fstatSync(fd)) || fs.realpathSync(`/proc/self/fd/${fd}`) !== file) {
        throw new Error('文件内容或路径在读取时发生变化');
      }
    };
    return { fd, stat, check };
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}

/** Read a bounded prefix from a checked descriptor on Linux. root must be canonical. */
export function readVaultFile(root, relativePath, maxBytes, expected = undefined) {
  const { fd, stat, check } = openVaultFile(root, relativePath, expected);
  try {
    const bytes = Buffer.alloc(Math.min(stat.size, maxBytes + 1));
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    check();
    const truncated = offset > maxBytes;
    const data = bytes.subarray(0, Math.min(offset, maxBytes));
    // Do not emit a replacement character for a partial trailing UTF-8 sequence.
    const content = truncated ? new StringDecoder('utf8').write(data) : data.toString('utf8');
    return { content, data, truncated };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * @param {string} vaultPath
 * @param {string} relativePath
 * @param {{ maxBytes?: number, excludePaths?: string[] }} options
 */
export function readMarkdownPage(vaultPath, relativePath, options = {}) {
  const { maxBytes = 50000, excludePaths = [] } = options;
  normalizeVaultPath(relativePath);
  if (!relativePath.endsWith('.md') || pageIsExcluded(relativePath, excludePaths)) {
    throw new Error('路径不是可读取的库内 Markdown 页面');
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 100000) throw new Error('无效的读取字节数');
  const { content, truncated } = readVaultFile(fs.realpathSync(vaultPath), relativePath, maxBytes);
  return { path: relativePath, content, truncated };
}
