/**
 * 索引构建器：遍历vault、增量更新、构建图谱
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { parseMarkdown } from './parser.mjs';
import { loadIndex, createEmptyIndex, writeIndex } from './storage.mjs';

// 默认排除的目录和文件模式
const DEFAULT_EXCLUDES = [
  /^\./,           // 以.开头的目录
  /^raw$/,         // raw目录
  /^@eaDir$/,      // 群晖的索引目录
  /^#recycle$/,    // 回收站
  /^node_modules$/
];

/**
 * 检查路径是否应该被排除
 * @param {string} name - 文件或目录名
 * @param {Array<RegExp>} excludes - 排除规则
 * @returns {boolean}
 */
function shouldExclude(name, excludes = DEFAULT_EXCLUDES) {
  return excludes.some(pattern => pattern.test(name));
}

/**
 * 递归遍历vault目录，收集所有.md文件
 * @param {string} vaultPath - vault根目录
 * @param {string} currentDir - 当前遍历的目录（相对路径）
 * @param {Array} results - 累积结果
 * @returns {Array<{relativePath: string, stat: fs.Stats}>}
 */
function walkVault(vaultPath, currentDir = '', results = []) {
  const fullPath = path.join(vaultPath, currentDir);
  
  try {
    const entries = fs.readdirSync(fullPath, { withFileTypes: true });
    
    for (const entry of entries) {
      const entryName = entry.name;
      const relativePath = currentDir ? path.join(currentDir, entryName) : entryName;
      const entryFullPath = path.join(vaultPath, relativePath);
      
      if (entry.isDirectory()) {
        // 检查是否应该排除
        if (!shouldExclude(entryName)) {
          walkVault(vaultPath, relativePath, results);
        }
      } else if (entry.isFile() && entryName.endsWith('.md')) {
        // 只收集.md文件
        try {
          const stat = fs.statSync(entryFullPath);
          results.push({
            relativePath,
            stat
          });
        } catch (error) {
          console.warn(`Failed to stat ${relativePath}: ${error.message}`);
        }
      }
    }
  } catch (error) {
    console.error(`Failed to read directory ${fullPath}: ${error.message}`);
  }
  
  return results;
}

/**
 * 计算文件的SHA256哈希
 * @param {string} filePath - 文件路径
 * @returns {string}
 */
function computeFileHash(filePath) {
  try {
    const content = fs.readFileSync(filePath);
    return 'sha256:' + crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
  } catch (error) {
    return 'error:' + error.message;
  }
}

/**
 * 检查文件是否需要重新解析
 * @param {string} relativePath - 相对路径
 * @param {fs.Stats} stat - 文件状态
 * @param {object} existingIndex - 现有索引
 * @returns {boolean}
 */
function needsUpdate(relativePath, stat, existingIndex) {
  if (!existingIndex || !existingIndex.files) {
    return true;
  }
  
  const existing = existingIndex.files[relativePath];
  if (!existing) {
    return true; // 新文件
  }
  
  // 比较mtime和size
  if (existing.mtimeMs !== stat.mtimeMs || existing.size !== stat.size) {
    return true;
  }
  
  return false;
}

/**
 * 解析单个文件并生成索引条目
 * @param {string} vaultPath - vault根目录
 * @param {string} relativePath - 文件相对路径
 * @param {fs.Stats} stat - 文件状态
 * @returns {object}
 */
function indexFile(vaultPath, relativePath, stat) {
  const fullPath = path.join(vaultPath, relativePath);
  
  try {
    const content = fs.readFileSync(fullPath, 'utf-8');
    const parsed = parseMarkdown(content, relativePath);
    const fileHash = computeFileHash(fullPath);
    
    // 提取双链的目标页面（只保留页面名，不含扩展名）
    const linksOut = parsed.wikiLinks.map(link => {
      // 移除.md扩展名（如果有）
      let target = link.target;
      if (target.endsWith('.md')) {
        target = target.slice(0, -3);
      }
      return target;
    });
    
    // 提取标题文本（不含层级信息）
    const headings = parsed.headings.map(h => h.text);
    
    return {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      hash: fileHash,
      title: parsed.title,
      tags: parsed.tags,
      aliases: parsed.aliases,
      headings,
      linksOut,
      sources: parsed.sources,
      excerpt: parsed.excerpt
    };
  } catch (error) {
    console.error(`Failed to index ${relativePath}: ${error.message}`);
    return {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      hash: 'error',
      title: path.basename(relativePath, '.md'),
      tags: [],
      aliases: [],
      headings: [],
      linksOut: [],
      sources: [],
      excerpt: '',
      error: error.message
    };
  }
}

/**
 * 构建文件名到路径的映射（用于解析双链）
 * @param {object} files - 文件索引
 * @returns {Map<string, Array<string>>} - 文件名 -> 路径列表
 */
function buildFileNameMap(files) {
  const nameMap = new Map();
  
  for (const relativePath of Object.keys(files)) {
    // 提取文件名（不含扩展名）
    const fileName = path.basename(relativePath, '.md');
    
    if (!nameMap.has(fileName)) {
      nameMap.set(fileName, []);
    }
    nameMap.get(fileName).push(relativePath);
  }
  
  return nameMap;
}

/**
 * 构建双链图谱
 * @param {object} files - 文件索引
 * @returns {object} - graph对象 {inbound: {targetPage: [sourcePage1, ...]}}
 */
function buildGraph(files) {
  const graph = {
    inbound: {}
  };
  
  // 构建文件名映射
  const nameMap = buildFileNameMap(files);
  
  // 遍历所有文件的出链
  for (const [sourcePath, fileData] of Object.entries(files)) {
    for (const linkTarget of fileData.linksOut || []) {
      // 尝试解析链接目标
      const possiblePaths = nameMap.get(linkTarget) || [];
      
      // 如果找到唯一匹配，建立链接
      if (possiblePaths.length === 1) {
        const targetPath = possiblePaths[0];
        
        if (!graph.inbound[targetPath]) {
          graph.inbound[targetPath] = [];
        }
        
        if (!graph.inbound[targetPath].includes(sourcePath)) {
          graph.inbound[targetPath].push(sourcePath);
        }
      }
      // 如果有多个匹配或没有匹配，暂时忽略（可以在health check中报告）
    }
  }
  
  return graph;
}

/**
 * 构建或更新索引
 * @param {string} vaultPath - vault路径
 * @param {object} options - 选项
 *   - forceRebuild: boolean - 强制全量重建
 *   - onProgress: function(current, total, file) - 进度回调
 * @returns {object} - 索引数据
 */
export function buildIndex(vaultPath, options = {}) {
  const { forceRebuild = false, onProgress } = options;
  
  // 加载现有索引
  let existingIndex = null;
  if (!forceRebuild) {
    const loadResult = loadIndex(vaultPath);
    if (loadResult.valid) {
      existingIndex = loadResult.index;
    }
  }
  
  // 创建新索引
  const newIndex = createEmptyIndex(vaultPath);
  
  // 遍历vault，收集所有.md文件
  const allFiles = walkVault(vaultPath);
  const totalFiles = allFiles.length;
  
  console.log(`Found ${totalFiles} markdown files in ${vaultPath}`);
  
  // 处理每个文件
  let processed = 0;
  let updated = 0;
  let reused = 0;
  
  for (const { relativePath, stat } of allFiles) {
    processed++;
    
    // 进度回调
    if (onProgress) {
      onProgress(processed, totalFiles, relativePath);
    }
    
    // 检查是否需要更新
    if (!forceRebuild && !needsUpdate(relativePath, stat, existingIndex)) {
      // 复用现有条目
      newIndex.files[relativePath] = existingIndex.files[relativePath];
      reused++;
    } else {
      // 重新解析
      newIndex.files[relativePath] = indexFile(vaultPath, relativePath, stat);
      updated++;
    }
  }
  
  // 构建图谱
  newIndex.graph = buildGraph(newIndex.files);
  
  // 更新构建时间
  newIndex.builtAt = new Date().toISOString();
  
  console.log(`Index built: ${updated} updated, ${reused} reused, ${totalFiles} total`);
  
  return newIndex;
}

/**
 * 构建索引并写入存储
 * @param {string} vaultPath - vault路径
 * @param {object} options - 选项
 * @returns {object} - 索引数据
 */
export function buildAndSaveIndex(vaultPath, options = {}) {
  const index = buildIndex(vaultPath, options);
  writeIndex(vaultPath, index);
  return index;
}
