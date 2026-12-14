#!/usr/bin/env node
/**
 * 阶段1回归测试：使用新的索引和检索层
 * 目标：召回率 >= 93.3%（阶段0基线）
 */
import fs from 'fs';
import path from 'path';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'url';
import { buildAndSaveIndex } from '../src/index/builder.mjs';
import { loadIndex } from '../src/index/storage.mjs';
import { search } from '../src/search/recall.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const OPS_WIKI_PATH = path.join(FIXTURES_DIR, 'ops-wiki-readonly');
const SEKHMET_WIKI_PATH = path.join(FIXTURES_DIR, 'sekhmet-wiki-readonly');
const QUERIES_FILE = path.join(__dirname, 'regression-queries.json');

const BASELINE_RECALL = 0.933; // 阶段0基线
const TOP_K = 10;
const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-wiki-regression-'));
process.on('exit', () => fs.rmSync(cacheDir, { recursive: true, force: true }));

// 运行测试
async function runRegressionTest() {
  console.log('='.repeat(60));
  console.log('阶段1回归测试：索引+检索层');
  console.log('='.repeat(60));
  console.log();
  
  // 1. 检查fixtures
  if (!fs.existsSync(OPS_WIKI_PATH) || !fs.existsSync(SEKHMET_WIKI_PATH)) {
    console.error('错误：fixtures不存在，请运行 ./scripts/setup-fixtures.sh');
    process.exit(1);
  }
  
  // 2. 构建或加载索引
  console.log('准备索引...');
  
  const coldStart = performance.now();
  const opsLoadResult = loadIndex(OPS_WIKI_PATH, cacheDir);
  if (!opsLoadResult.valid) {
    console.log('构建ops-wiki索引...');
    buildAndSaveIndex(OPS_WIKI_PATH, { cacheDir });
  } else {
    console.log('✓ ops-wiki索引已存在');
  }
  
  const sekhmetLoadResult = loadIndex(SEKHMET_WIKI_PATH, cacheDir);
  if (!sekhmetLoadResult.valid) {
    console.log('构建sekhmet-wiki索引...');
    buildAndSaveIndex(SEKHMET_WIKI_PATH, { cacheDir });
  } else {
    console.log('✓ sekhmet-wiki索引已存在');
  }
  
  console.log();
  
  const coldBuildMs = performance.now() - coldStart;

  // 3. 加载回归查询集
  const queriesData = JSON.parse(fs.readFileSync(QUERIES_FILE, 'utf-8'));
  const queries = queriesData.queries;
  
  console.log(`加载回归查询集：${queries.length}条查询`);
  console.log();
  
  // 4. 执行查询
  const results = [];
  let totalHits = 0;
  let totalQueries = 0;
  const queryTimes = [];

  for (const query of queries) {
    const start = performance.now();
    // 确定在哪个库中搜索
    const isOpsQuery = query.expectedPages.some(p => p.startsWith('ops-wiki/'));
    const isSekhmetQuery = query.expectedPages.some(p => p.startsWith('sekhmet-wiki/'));
    
    let searchResults = [];
    
    // 搜索ops-wiki
    if (isOpsQuery || (!isOpsQuery && !isSekhmetQuery)) {
      try {
        const opsResult = await search(OPS_WIKI_PATH, query.query, { limit: TOP_K, cacheDir });
        searchResults = searchResults.concat(
          opsResult.results.map(r => ({ ...r, vault: 'ops-wiki' }))
        );
      } catch (error) {
        console.error(`查询"${query.query}"失败 (ops-wiki):`, error.message);
      }
    }
    
    // 搜索sekhmet-wiki
    if (isSekhmetQuery) {
      try {
        const sekhmetResult = await search(SEKHMET_WIKI_PATH, query.query, { limit: TOP_K, cacheDir });
        searchResults = searchResults.concat(
          sekhmetResult.results.map(r => ({ ...r, vault: 'sekhmet-wiki' }))
        );
      } catch (error) {
        console.error(`查询"${query.query}"失败 (sekhmet-wiki):`, error.message);
      }
    }
    
    // 重新按得分排序并取Top-K
    searchResults.sort((a, b) => b.score - a.score);
    const topK = searchResults.slice(0, TOP_K);
    
    // 检查是否命中期望页面
    const topKPaths = topK.map(r => `${r.vault}/${r.path}`);
    const expectedPaths = query.expectedPages.map(p => 
      p.replace('ops-wiki/', 'ops-wiki-readonly/')
        .replace('sekhmet-wiki/', 'sekhmet-wiki-readonly/')
    );
    
    const hits = expectedPaths.filter(expectedPath => {
      return topKPaths.some(topPath => {
        const normalizedTop = topPath.replace('-readonly', '');
        const normalizedExpected = expectedPath.replace('-readonly', '');
        return normalizedTop === normalizedExpected;
      });
    });
    
    const recall = hits.length / expectedPaths.length;
    
    if (recall > 0) {
      totalHits++;
    }
    totalQueries++;
    queryTimes.push(performance.now() - start);

    results.push({
      query: query.query,
      id: query.id,
      expectedPages: query.expectedPages,
      topK: topK.map(r => `${r.vault}/${r.path}`),
      hits,
      recall,
      success: recall > 0
    });
  }
  
  // 5. 生成报告
  const recallAt10 = totalHits / totalQueries;
  queryTimes.sort((a, b) => a - b);
  const queryP95Ms = queryTimes[Math.ceil(queryTimes.length * 0.95) - 1];
  
  console.log('='.repeat(60));
  console.log('回归测试结果');
  console.log('='.repeat(60));
  console.log();
  console.log(`总查询数: ${totalQueries}`);
  console.log(`命中查询数: ${totalHits}`);
  console.log(`召回率@10: ${(recallAt10 * 100).toFixed(1)}%`);
  console.log(`阶段0基线: ${(BASELINE_RECALL * 100).toFixed(1)}%`);
  console.log(`两库冷建索引 ${coldBuildMs.toFixed(1)} ms，查询 p95 ${queryP95Ms.toFixed(1)} ms`);
  console.log();
  
  if (recallAt10 >= BASELINE_RECALL) {
    const improvement = ((recallAt10 - BASELINE_RECALL) * 100).toFixed(1);
    console.log(`✓ 达到基线要求 (${improvement >= 0 ? '+' : ''}${improvement}%)`);
  } else {
    const decline = ((BASELINE_RECALL - recallAt10) * 100).toFixed(1);
    console.log(`✗ 低于基线 (-${decline}%)`);
  }
  console.log();
  
  // 失败查询
  const failedQueries = results.filter(r => !r.success);
  
  if (failedQueries.length > 0) {
    console.log('='.repeat(60));
    console.log(`失败的查询 (${failedQueries.length}/${totalQueries})`);
    console.log('='.repeat(60));
    console.log();
    
    for (const result of failedQueries) {
      console.log(`${result.id}: "${result.query}"`);
      console.log(`  期望: ${result.expectedPages.join(', ')}`);
      console.log(`  Top-3:`);
      result.topK.slice(0, 3).forEach((p, i) => {
        console.log(`    ${i + 1}. ${p}`);
      });
      console.log();
    }
  }
  
  // 保存详细结果
  const outputFile = path.join(__dirname, 'regression-phase1-results.json');
  fs.writeFileSync(outputFile, JSON.stringify({
    meta: {
      timestamp: new Date().toISOString(),
      phase: 1,
      totalQueries,
      totalHits,
      recallAt10,
      coldBuildMs,
      queryP95Ms,
      baseline: BASELINE_RECALL,
      passed: recallAt10 >= BASELINE_RECALL
    },
    results
  }, null, 2));
  
  console.log('='.repeat(60));
  console.log(`详细结果: ${outputFile}`);
  console.log('='.repeat(60));
  
  process.exit(recallAt10 >= BASELINE_RECALL ? 0 : 1);
}

runRegressionTest();
