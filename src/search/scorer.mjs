/**
 * 打分器：TF-IDF + 字段加权
 */
import { tokenize, termFrequency } from './tokenizer.mjs';

/**
 * 计算IDF（基于整个索引）
 * @param {object} index - 索引数据
 * @returns {Object<string, number>} - IDF映射
 */
export function calculateIDF(index) {
  const docCount = Object.keys(index.files).length;
  const docFreq = {};
  
  // 遍历所有文档，统计每个词项出现在多少文档中
  for (const fileData of Object.values(index.files)) {
    // 合并title、tags、excerpt的tokens
    const allText = [
      fileData.title || '',
      ...(fileData.tags || []),
      fileData.excerpt || ''
    ].join(' ');
    
    const tokens = tokenize(allText);
    const uniqueTokens = new Set(tokens);
    
    for (const token of uniqueTokens) {
      docFreq[token] = (docFreq[token] || 0) + 1;
    }
  }
  
  // 计算IDF
  const idf = {};
  for (const [token, df] of Object.entries(docFreq)) {
    idf[token] = Math.log(docCount / df);
  }
  
  return idf;
}

/**
 * 计算字段的TF-IDF得分
 * @param {Array<string>} queryTokens - 查询词
 * @param {string} fieldText - 字段文本
 * @param {Object<string, number>} idf - IDF映射
 * @param {number} weight - 字段权重
 * @returns {number}
 */
export function scoreField(queryTokens, fieldText, idf, weight = 1.0) {
  if (!fieldText) return 0;
  
  const docTokens = tokenize(fieldText);
  const docTF = termFrequency(docTokens);
  
  let score = 0;
  for (const token of queryTokens) {
    const tf = docTF[token] || 0;
    const tokenIDF = idf[token] || 0;
    score += tf * tokenIDF;
  }
  
  return score * weight;
}

/**
 * 计算文档的总得分（多字段加权）
 * @param {Array<string>} queryTokens - 查询词
 * @param {object} fileData - 文件数据
 * @param {Object<string, number>} idf - IDF映射
 * @param {object} weights - 字段权重 {title, tags, excerpt}
 * @returns {number}
 */
export function scoreDocument(queryTokens, fileData, idf, weights = {}) {
  const defaultWeights = {
    title: 5.0,
    tags: 2.0,
    excerpt: 1.0
  };
  
  const finalWeights = { ...defaultWeights, ...weights };
  
  let totalScore = 0;
  
  // title得分
  totalScore += scoreField(queryTokens, fileData.title, idf, finalWeights.title);
  
  // tags得分
  if (fileData.tags && fileData.tags.length > 0) {
    const tagsText = fileData.tags.join(' ');
    totalScore += scoreField(queryTokens, tagsText, idf, finalWeights.tags);
  }
  
  // excerpt得分
  totalScore += scoreField(queryTokens, fileData.excerpt, idf, finalWeights.excerpt);
  
  return totalScore;
}

/**
 * 对索引中的所有文档进行打分
 * @param {Array<string>} queryTokens - 查询词
 * @param {object} index - 索引数据
 * @param {object} weights - 字段权重
 * @returns {Array<{path: string, score: number}>} - 排序后的结果
 */
export function scoreAllDocuments(queryTokens, index, weights = {}) {
  const idf = calculateIDF(index);
  const results = [];
  
  for (const [path, fileData] of Object.entries(index.files)) {
    const score = scoreDocument(queryTokens, fileData, idf, weights);
    
    if (score > 0) {
      results.push({ path, score });
    }
  }
  
  // 按得分降序排序
  results.sort((a, b) => b.score - a.score);
  
  return results;
}
