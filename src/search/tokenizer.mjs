/**
 * 分词器：中文2-gram + 拉丁词整词
 * 复用阶段0 baseline.mjs 的成功经验（召回率93.3%）
 */

/**
 * 分词：中文2-gram + 拉丁词整词
 * @param {string} text - 输入文本
 * @returns {Array<string>} - 词项列表
 */
export function tokenize(text) {
  const normalized = text.toLowerCase()
    .replace(/[^\u4e00-\u9fa5a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  
  const tokens = [];
  
  // 拉丁词（连续字母数字）
  const latinWords = normalized.match(/[a-z0-9]+/g) || [];
  tokens.push(...latinWords);
  
  // 中文2-gram
  const cjkChars = normalized.replace(/[a-z0-9\s]/g, '');
  for (let i = 0; i < cjkChars.length - 1; i++) {
    tokens.push(cjkChars.slice(i, i + 2));
  }
  
  return tokens;
}

/**
 * 计算词频
 * @param {Array<string>} tokens - 词项列表
 * @returns {Object<string, number>} - 词频映射
 */
export function termFrequency(tokens) {
  const tf = {};
  for (const token of tokens) {
    tf[token] = (tf[token] || 0) + 1;
  }
  return tf;
}

/**
 * 提取查询词（规范化 + 去停用词）
 * @param {string} query - 查询字符串
 * @returns {Array<string>} - 查询词列表
 */
export function queryTerms(query) {
  // 简单实现：直接分词，不去停用词
  // 阶段0的基线测试表明这已经足够有效（93.3%召回率）
  return tokenize(query);
}

/**
 * 检查词项是否匹配
 * @param {string} term - 词项
 * @param {Array<string>} tokens - 目标词项列表
 * @returns {boolean}
 */
export function includesTerm(term, tokens) {
  return tokens.includes(term);
}

/**
 * 批量检查词项匹配
 * @param {Array<string>} queryTokens - 查询词列表
 * @param {Array<string>} docTokens - 文档词列表
 * @returns {number} - 匹配的词项数量
 */
export function countMatches(queryTokens, docTokens) {
  let count = 0;
  for (const token of queryTokens) {
    if (includesTerm(token, docTokens)) {
      count++;
    }
  }
  return count;
}
