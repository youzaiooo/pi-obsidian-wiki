/**
 * 索引存储：负责索引的读取、写入和验证
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

// Reparse older snapshots to refresh metadata extracted before CRLF/BOM support.
const INDEX_VERSION = 3;

// 缓存目录
const CACHE_BASE_DIR = path.join(os.homedir(), '.cache', 'pi-obsidian-wiki');

export function getAgentIndexCacheDir(agentDir) {
  return path.join(agentDir, 'extension-data', 'pi-obsidian-wiki', 'index');
}

/**
 * 根据vault路径生成hash（用于缓存目录名）
 * @param {string} vaultPath - vault绝对路径
 * @returns {string}
 */
export function getVaultHash(vaultPath) {
  const normalizedPath = path.resolve(vaultPath);
  return crypto.createHash('sha256').update(normalizedPath).digest('hex').slice(0, 16);
}

/**
 * 获取索引文件路径
 * @param {string} vaultPath - vault路径
 * @returns {string}
 */
export function getIndexPath(vaultPath, cacheDir = CACHE_BASE_DIR) {
  const vaultHash = getVaultHash(vaultPath);
  return path.join(cacheDir, vaultHash, 'index.json');
}

/**
 * 确保缓存目录存在
 * @param {string} vaultPath - vault路径
 */
export function ensureCacheDir(vaultPath, cacheRoot = CACHE_BASE_DIR) {
  const cacheDir = path.dirname(getIndexPath(vaultPath, cacheRoot));
  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
}

/**
 * 原子写入索引文件
 * @param {string} vaultPath - vault路径
 * @param {object} indexData - 索引数据
 */
export function writeIndex(vaultPath, indexData, cacheDir = CACHE_BASE_DIR) {
  ensureCacheDir(vaultPath, cacheDir);
  const indexPath = getIndexPath(vaultPath, cacheDir);
  const tmpPath = indexPath + '.tmp.' + crypto.randomUUID();
  const fd = fs.openSync(tmpPath, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(indexData), 'utf-8');
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpPath, indexPath);
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

/**
 * 读取索引文件
 * @param {string} vaultPath - vault路径
 * @returns {object | null}
 */
export function readIndex(vaultPath, cacheDir = CACHE_BASE_DIR) {
  const indexPath = getIndexPath(vaultPath, cacheDir);
  
  try {
    const fd = fs.openSync(indexPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1) return null;
      return JSON.parse(fs.readFileSync(fd, 'utf-8'));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * 验证索引有效性
 * @param {object} indexData - 索引数据
 * @param {string} vaultPath - vault路径
 * @returns {{valid: boolean, reason?: string}}
 */
export function validateIndex(indexData, vaultPath) {
  if (!indexData) {
    return { valid: false, reason: 'Index is null or undefined' };
  }
  
  // 检查版本
  if (indexData.version !== INDEX_VERSION) {
    return { valid: false, reason: `Index version mismatch: expected ${INDEX_VERSION}, got ${indexData.version}` };
  }
  
  // 检查vault路径
  const normalizedVaultPath = path.resolve(vaultPath);
  if (indexData.vault !== normalizedVaultPath) {
    return { valid: false, reason: `Vault path mismatch: expected ${normalizedVaultPath}, got ${indexData.vault}` };
  }
  
  // 检查必需字段
  if (!indexData.builtAt) {
    return { valid: false, reason: 'Missing builtAt field' };
  }
  
  if (!indexData.files || typeof indexData.files !== 'object' || Array.isArray(indexData.files)) {
    return { valid: false, reason: 'Missing or invalid files field' };
  }
  
  const inbound = indexData.graph?.inbound;
  if (!inbound || typeof inbound !== 'object' || Array.isArray(inbound) ||
      Object.values(inbound).some(value => !Array.isArray(value))) {
    return { valid: false, reason: 'Missing or invalid graph field' };
  }
  const validEntry = entry => entry &&
    ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every(key => Number.isFinite(entry[key])) &&
    typeof entry.title === 'string' && typeof entry.excerpt === 'string' &&
    ['tags', 'linksOut', 'sources'].every(key => Array.isArray(entry[key]) &&
      entry[key].every(value => typeof value === 'string'));
  if (!Object.values(indexData.files).every(validEntry)) {
    return { valid: false, reason: 'Invalid file entries' };
  }
  
  return { valid: true };
}

/**
 * 读取并验证索引
 * @param {string} vaultPath - vault路径
 * @returns {{index: object | null, valid: boolean, reason?: string}}
 */
export function loadIndex(vaultPath, cacheDir = CACHE_BASE_DIR) {
  const indexData = readIndex(vaultPath, cacheDir);
  
  if (!indexData) {
    return { index: null, valid: false, reason: 'Index file not found' };
  }
  
  const validation = validateIndex(indexData, vaultPath);
  
  return {
    index: validation.valid ? indexData : null,
    valid: validation.valid,
    reason: validation.reason
  };
}

/**
 * 删除索引文件
 * @param {string} vaultPath - vault路径
 * @returns {boolean} - 是否成功删除
 */
export function deleteIndex(vaultPath, cacheDir = CACHE_BASE_DIR) {
  const indexPath = getIndexPath(vaultPath, cacheDir);
  
  if (!fs.existsSync(indexPath)) {
    return false;
  }
  
  try {
    fs.unlinkSync(indexPath);
    return true;
  } catch (error) {
    console.error(`Failed to delete index at ${indexPath}:`, error.message);
    return false;
  }
}

/**
 * 创建空索引结构
 * @param {string} vaultPath - vault路径
 * @returns {object}
 */
export function createEmptyIndex(vaultPath) {
  const normalizedPath = path.resolve(vaultPath);
  const vaultHash = getVaultHash(vaultPath);
  
  return {
    version: INDEX_VERSION,
    vault: normalizedPath,
    vaultHash,
    builtAt: new Date().toISOString(),
    files: {},
    graph: {
      inbound: {}
    }
  };
}
