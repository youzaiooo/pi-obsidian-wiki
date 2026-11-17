#!/usr/bin/env node
/**
 * 阶段0基线测试：简单全文本扫描，建立召回率基线
 * 不使用索引，直接扫描所有文件，用于对比阶段1的索引实现
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ============ 配置 ============
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const QUERIES_FILE = path.join(__dirname, 'regression-queries.json');
const TOP_K = 10;

// ============ 工具函数 ============

// 简单的中文2-gram分词 + 拉丁词整词
function tokenize(text) {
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

// 计算词频
function termFrequency(tokens) {
  const tf = {};
  for (const token of tokens) {
    tf[token] = (tf[token] || 0) + 1;
  }
  return tf;
}

// 计算IDF（简化版，基于文档集）
function calculateIDF(allDocs) {
  const docCount = allDocs.length;
  const docFreq = {};
  
  for (const doc of allDocs) {
    const uniqueTokens = new Set(doc.tokens);
    for (const token of uniqueTokens) {
      docFreq[token] = (docFreq[token] || 0) + 1;
    }
  }
  
  const idf = {};
  for (const [token, df] of Object.entries(docFreq)) {
    idf[token] = Math.log(docCount / df);
  }
  
  return idf;
}

// 计算查询与文档的相似度
function similarity(queryTokens, docTF, idf) {
  let score = 0;
  const queryTF = termFrequency(queryTokens);
  
  for (const [token, qFreq] of Object.entries(queryTF)) {
    const dFreq = docTF[token] || 0;
    const tokenIDF = idf[token] || 0;
    score += qFreq * dFreq * tokenIDF;
  }
  
  return score;
}

// 递归读取所有md文件
function loadAllDocuments(rootDir) {
  const docs = [];
  
  function walk(dir) {
    const files = fs.readdirSync(dir);
    
    for (const file of files) {
      const fullPath = path.join(dir, file);
      const stat = fs.statSync(fullPath);
      
      if (stat.isDirectory()) {
        if (file.startsWith('.') || file === 'raw' || file === '@eaDir') {
          continue;
        }
        walk(fullPath);
      } else if (file.endsWith('.md')) {
        const content = fs.readFileSync(fullPath, 'utf-8');
        const relativePath = fullPath.replace(FIXTURES_DIR + '/', '');
        const tokens = tokenize(content);
        const tf = termFrequency(tokens);
        
        docs.push({
          path: relativePath,
          content,
          tokens,
          tf
        });
      }
    }
  }
  
  walk(rootDir);
  return docs;
}

// ============ 主函数 ============

function runBaseline() {
  console.log('='.repeat(60));
  console.log('阶段0基线测试：回归查询集召回率与噪声率');
  console.log('='.repeat(60));
  console.log();
  
  // 1. 加载回归查询集
  const queriesData = JSON.parse(fs.readFileSync(QUERIES_FILE, 'utf-8'));
  const queries = queriesData.queries;
  console.log(`✓ 加载回归查询集: ${queries.length} 条查询`);
  
  // 2. 加载所有文档
  const opsWikiDir = path.join(FIXTURES_DIR, 'ops-wiki-readonly');
  const sekhmetWikiDir = path.join(FIXTURES_DIR, 'sekhmet-wiki-readonly');
  
  const opsDocs = loadAllDocuments(opsWikiDir);
  const sekhmetDocs = loadAllDocuments(sekhmetWikiDir);
  const allDocs = [...opsDocs, ...sekhmetDocs];
  
  console.log(`✓ 加载文档: ops-wiki=${opsDocs.length}, sekhmet-wiki=${sekhmetDocs.length}, 总计=${allDocs.length}`);
  
  // 3. 计算IDF
  const idf = calculateIDF(allDocs);
  console.log(`✓ 计算IDF: ${Object.keys(idf).length} 个词项`);
  console.log();
  
  // 4. 对每个查询进行检索
  const results = [];
  let totalHits = 0;
  let totalQueries = 0;
  
  for (const query of queries) {
    const queryTokens = tokenize(query.query);
    
    // 计算每个文档的得分
    const scores = allDocs.map(doc => ({
      path: doc.path,
      score: similarity(queryTokens, doc.tf, idf)
    }));
    
    // 排序并取top-K
    scores.sort((a, b) => b.score - a.score);
    const topK = scores.slice(0, TOP_K);
    
    // 检查是否命中期望页面
    const topKPaths = topK.map(s => s.path);
    const expectedPaths = query.expectedPages;
    
    // 修复路径匹配：将期望路径的 ops-wiki/sekhmet-wiki 转换为 -readonly 形式
    const hits = expectedPaths.filter(expectedPath => {
      const readonlyPath = expectedPath
        .replace('ops-wiki/', 'ops-wiki-readonly/')
        .replace('sekhmet-wiki/', 'sekhmet-wiki-readonly/');
      return topKPaths.includes(readonlyPath);
    });
    
    const recall = hits.length / expectedPaths.length;
    
    if (recall > 0) {
      totalHits++;
    }
    totalQueries++;
    
    results.push({
      query: query.query,
      id: query.id,
      expectedPages: expectedPaths,
      topK: topK.map(s => s.path),
      hits,
      recall,
      success: recall > 0
    });
  }
  
  // 5. 生成基线报告
  const recallAt10 = totalHits / totalQueries;
  
  console.log('='.repeat(60));
  console.log('基线结果摘要');
  console.log('='.repeat(60));
  console.log();
  console.log(`总查询数: ${totalQueries}`);
  console.log(`命中查询数 (Recall@10 > 0): ${totalHits}`);
  console.log(`召回率@10: ${(recallAt10 * 100).toFixed(1)}%`);
  console.log();
  
  const failedQueries = results.filter(r => !r.success);
  
  if (recallAt10 >= queriesData.meta.minRecallAt10) {
    console.log(`✓ 达到最小召回率要求: ${(queriesData.meta.minRecallAt10 * 100).toFixed(0)}%`);
  } else {
    console.log(`✗ 未达到最小召回率要求: ${(queriesData.meta.minRecallAt10 * 100).toFixed(0)}%`);
    console.log(`  当前: ${(recallAt10 * 100).toFixed(1)}%, 需要: ${(queriesData.meta.minRecallAt10 * 100).toFixed(0)}%`);
  }
  console.log();
  
  if (failedQueries.length > 0) {
    console.log('='.repeat(60));
    console.log(`失败的查询 (${failedQueries.length}/${totalQueries})`);
    console.log('='.repeat(60));
    console.log();
    
    for (const result of failedQueries) {
      console.log(`${result.id}: "${result.query}"`);
      console.log(`  期望页面: ${result.expectedPages.join(', ')}`);
      console.log(`  Top-3 实际结果:`);
      result.topK.slice(0, 3).forEach((path, i) => {
        console.log(`    ${i + 1}. ${path}`);
      });
      console.log();
    }
  }
  
  // 6. 保存详细结果
  const outputFile = path.join(__dirname, 'baseline-results.json');
  fs.writeFileSync(outputFile, JSON.stringify({
    meta: {
      timestamp: new Date().toISOString(),
      totalQueries,
      totalHits,
      recallAt10,
      minRecallAt10: queriesData.meta.minRecallAt10,
      passed: recallAt10 >= queriesData.meta.minRecallAt10
    },
    results
  }, null, 2));
  
  console.log('='.repeat(60));
  console.log(`详细结果已保存: ${outputFile}`);
  console.log('='.repeat(60));
  
  // 7. 退出码
  process.exit(recallAt10 >= queriesData.meta.minRecallAt10 ? 0 : 1);
}

runBaseline();
