/**
 * 召回逻辑：查询 -> 分词 -> 打分 -> Top-K -> 格式化
 */
import fs from 'fs';
import path from 'path';
import { queryTerms, tokenize } from './tokenizer.mjs';
import { scoreAllDocuments } from './scorer.mjs';
import { loadIndex } from '../index/storage.mjs';

/**
 * 快速统计 vault 中 .md 文件数量（不解析内容）
 * @param {string} dir
 * @param {number} depth
 * @returns {number}
 */
function countVaultFiles(dir, depth = 0) {
  if (depth > 8) return 0;
  let count = 0;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      if (entry.isDirectory()) {
        count += countVaultFiles(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        count++;
      }
    }
  } catch { /* skip */ }
  return count;
}

/**
 * 生成查询词的高亮片段
 * @param {string} text - 原文本
 * @param {Array<string>} queryTokens - 查询词
 * @param {number} maxLength - 最大长度
 * @returns {string}
 */
function highlightExcerpt(text, queryTokens, maxLength = 200) {
  if (!text) return '';
  
  // 找到第一个匹配的查询词位置
  const lowerText = text.toLowerCase();
  let firstMatchPos = -1;
  
  for (const token of queryTokens) {
    const pos = lowerText.indexOf(token.toLowerCase());
    if (pos !== -1 && (firstMatchPos === -1 || pos < firstMatchPos)) {
      firstMatchPos = pos;
    }
  }
  
  // 如果没有匹配，返回开头
  if (firstMatchPos === -1) {
    return text.slice(0, maxLength);
  }
  
  // 从匹配位置往前取一些上下文
  const contextBefore = 50;
  const start = Math.max(0, firstMatchPos - contextBefore);
  const end = Math.min(text.length, start + maxLength);
  
  let excerpt = text.slice(start, end);
  
  // 添加省略号
  if (start > 0) excerpt = '...' + excerpt;
  if (end < text.length) excerpt = excerpt + '...';
  
  return excerpt;
}

/**
 * 格式化搜索结果
 * @param {Array<{path: string, score: number}>} scoredResults - 打分结果
 * @param {object} index - 索引数据
 * @param {Array<string>} queryTokens - 查询词
 * @param {number} limit - 返回结果数量
 * @returns {Array<object>}
 */
function formatResults(scoredResults, index, queryTokens, limit) {
  const results = [];
  
  for (let i = 0; i < Math.min(scoredResults.length, limit); i++) {
    const { path, score } = scoredResults[i];
    const fileData = index.files[path];
    
    if (!fileData) continue;
    
    // 生成高亮片段
    const excerpt = highlightExcerpt(fileData.excerpt, queryTokens);
    
    // 统计入链数量
    const inboundCount = index.graph.inbound[path]?.length || 0;
    
    results.push({
      path,
      title: fileData.title,
      excerpt,
      score,
      tags: fileData.tags || [],
      sources: fileData.sources || [],
      inboundLinks: inboundCount,
      linksOut: (fileData.linksOut || []).length
    });
  }
  
  return results;
}

/**
 * 搜索vault
 * @param {string} vaultPath - vault路径
 * @param {string} query - 查询字符串
 * @param {object} options - 选项
 *   - limit: number - 返回结果数量（默认10）
 *   - weights: object - 字段权重
 * @returns {Promise<{results: Array, query: string, totalMatches: number, vault: string}>}
 */
export async function search(vaultPath, query, options = {}) {
  const { limit = 10, weights } = options;
  
  // 加载索引
  let loadResult = loadIndex(vaultPath);
  
  // 如果索引无效，自动重建
  if (!loadResult.valid) {
    console.log(`[pi-obsidian-wiki] 索引无效（${loadResult.reason}），自动重建...`);
    
    try {
      const { buildAndSaveIndex } = await import('../index/builder.mjs');
      buildAndSaveIndex(vaultPath);
      console.log(`[pi-obsidian-wiki] ✓ 索引重建完成`);
      
      // 重新加载
      loadResult = loadIndex(vaultPath);
      
      if (!loadResult.valid) {
        throw new Error(`索引重建后仍然无效: ${loadResult.reason}`);
      }
    } catch (error) {
      throw new Error(`索引重建失败: ${error.message}`);
    }
  } else {
    // 索引有效，但检查文件数量是否变化
    const vaultCount = countVaultFiles(vaultPath);
    const indexedCount = Object.keys(loadResult.index.files).length;
    if (vaultCount !== indexedCount) {
      console.log(`[pi-obsidian-wiki] 文件数量变化 (${indexedCount} → ${vaultCount})，增量重建...`);
      try {
        const { buildAndSaveIndex } = await import('../index/builder.mjs');
        buildAndSaveIndex(vaultPath);
        loadResult = loadIndex(vaultPath);
      } catch (error) {
        // 重建失败，继续使用旧索引
        console.warn(`[pi-obsidian-wiki] 增量重建失败，使用旧索引: ${error.message}`);
      }
    }
  }
  
  const index = loadResult.index;
  
  // 分词
  const tokens = queryTerms(query);
  
  if (tokens.length === 0) {
    return {
      results: [],
      query,
      totalMatches: 0,
      vault: vaultPath
    };
  }
  
  // 打分
  const scoredResults = scoreAllDocuments(tokens, index, weights);
  
  // 格式化结果
  const results = formatResults(scoredResults, index, tokens, limit);
  
  return {
    results,
    query,
    totalMatches: scoredResults.length,
    vault: vaultPath
  };
}

/**
 * 读取单个文件的完整内容
 * @param {string} vaultPath - vault路径
 * @param {string} relativePath - 文件相对路径
 * @param {object} options - 选项
 *   - maxBytes: number - 最大读取字节数
 * @returns {{content: string, path: string, truncated: boolean}}
 */
export function readPage(vaultPath, relativePath, options = {}) {
  const { maxBytes = 50000 } = options;
  
  // 路径安全检查
  if (relativePath.includes('..') || relativePath.startsWith('/')) {
    throw new Error('Invalid path: path traversal detected');
  }
  
  const fullPath = path.join(vaultPath, relativePath);
  
  // 检查文件是否存在
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File not found: ${relativePath}`);
  }
  
  // 读取文件
  const content = fs.readFileSync(fullPath, 'utf-8');
  
  // 截断检查
  const truncated = content.length > maxBytes;
  const finalContent = truncated ? content.slice(0, maxBytes) : content;
  
  return {
    content: finalContent,
    path: relativePath,
    truncated
  };
}
