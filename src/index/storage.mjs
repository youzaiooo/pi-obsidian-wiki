/**
 * 索引存储：负责索引的读取、写入和验证
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

// 索引版本
const INDEX_VERSION = 1;

// 缓存目录
const CACHE_BASE_DIR = path.join(os.homedir(), '.cache', 'pi-obsidian-wiki');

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
export function getIndexPath(vaultPath) {
  const vaultHash = getVaultHash(vaultPath);
  return path.join(CACHE_BASE_DIR, vaultHash, 'index.json');
}

/**
 * 确保缓存目录存在
 * @param {string} vaultPath - vault路径
 */
export function ensureCacheDir(vaultPath) {
  const indexPath = getIndexPath(vaultPath);
  const cacheDir = path.dirname(indexPath);
  
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }
}

/**
 * 原子写入索引文件
 * @param {string} vaultPath - vault路径
 * @param {object} indexData - 索引数据
 */
export function writeIndex(vaultPath, indexData) {
  ensureCacheDir(vaultPath);
  
  const indexPath = getIndexPath(vaultPath);
  const tmpPath = `${indexPath}.tmp.${Date.now()}`;
  
  try {
    // 写入临时文件
    fs.writeFileSync(tmpPath, JSON.stringify(indexData, null, 2), 'utf-8');
    
    // 原子重命名
    fs.renameSync(tmpPath, indexPath);
  } catch (error) {
    // 清理临时文件
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath);
    }
    throw new Error(`Failed to write index: ${error.message}`);
  }
}

/**
 * 读取索引文件
 * @param {string} vaultPath - vault路径
 * @returns {object | null}
 */
export function readIndex(vaultPath) {
  const indexPath = getIndexPath(vaultPath);
  
  if (!fs.existsSync(indexPath)) {
    return null;
  }
  
  try {
    const content = fs.readFileSync(indexPath, 'utf-8');
    return JSON.parse(content);
  } catch (error) {
    console.error(`Failed to read index at ${indexPath}:`, error.message);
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
  
  if (!indexData.files || typeof indexData.files !== 'object') {
    return { valid: false, reason: 'Missing or invalid files field' };
  }
  
  if (!indexData.graph || typeof indexData.graph !== 'object') {
    return { valid: false, reason: 'Missing or invalid graph field' };
  }
  
  return { valid: true };
}

/**
 * 读取并验证索引
 * @param {string} vaultPath - vault路径
 * @returns {{index: object | null, valid: boolean, reason?: string}}
 */
export function loadIndex(vaultPath) {
  const indexData = readIndex(vaultPath);
  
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
export function deleteIndex(vaultPath) {
  const indexPath = getIndexPath(vaultPath);
  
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
