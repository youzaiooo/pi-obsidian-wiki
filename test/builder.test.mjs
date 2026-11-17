#!/usr/bin/env node
/**
 * builder.mjs 集成测试
 * 使用真实的test/fixtures/ops-wiki-readonly进行测试
 */
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildIndex, buildAndSaveIndex } from '../src/index/builder.mjs';
import { loadIndex, deleteIndex } from '../src/index/storage.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const OPS_WIKI_PATH = path.join(FIXTURES_DIR, 'ops-wiki-readonly');

// 运行测试
function runTests() {
  console.log('开始运行builder.mjs集成测试...\n');
  
  let passed = 0;
  let failed = 0;
  
  // Test 1: 检查fixtures是否存在
  try {
    assert(fs.existsSync(OPS_WIKI_PATH), 'ops-wiki-readonly fixture should exist');
    console.log('✓ Test 1: fixtures存在');
    passed++;
  } catch (e) {
    console.error('✗ Test 1 failed:', e.message);
    console.error('  提示：运行 ./scripts/setup-fixtures.sh 生成fixtures');
    failed++;
    process.exit(1);
  }
  
  // Test 2: 首次构建索引（全量）
  try {
    console.log('构建索引中...');
    deleteIndex(OPS_WIKI_PATH); // 清理旧索引
    
    const startTime = Date.now();
    const index = buildIndex(OPS_WIKI_PATH, {
      onProgress: (current, total) => {
        if (current % 20 === 0 || current === total) {
          process.stdout.write(`\r  进度: ${current}/${total}`);
        }
      }
    });
    const elapsed = Date.now() - startTime;
    
    console.log(`\n  耗时: ${elapsed}ms`);
    
    assert(index !== null, 'Should build index');
    assert(typeof index.files === 'object', 'Should have files');
    assert(Object.keys(index.files).length > 0, 'Should have indexed files');
    assert(typeof index.graph === 'object', 'Should have graph');
    
    const fileCount = Object.keys(index.files).length;
    console.log(`✓ Test 2: 首次构建索引 (${fileCount}个文件, ${elapsed}ms)`);
    passed++;
    
    // 验证性能要求：冷启动<60s
    if (elapsed > 60000) {
      console.warn(`  警告: 冷启动耗时${elapsed}ms，超过60s的要求`);
    }
  } catch (e) {
    console.error('✗ Test 2 failed:', e.message);
    failed++;
  }
  
  // Test 3: 保存并加载索引
  try {
    deleteIndex(OPS_WIKI_PATH);
    
    const index = buildAndSaveIndex(OPS_WIKI_PATH);
    const loadResult = loadIndex(OPS_WIKI_PATH);
    
    assert(loadResult.valid, 'Should load saved index');
    assert(loadResult.index !== null, 'Should have index data');
    assert.strictEqual(loadResult.index.version, index.version);
    assert.strictEqual(Object.keys(loadResult.index.files).length, Object.keys(index.files).length);
    
    console.log('✓ Test 3: 保存并加载索引');
    passed++;
  } catch (e) {
    console.error('✗ Test 3 failed:', e.message);
    failed++;
  }
  
  // Test 4: 增量更新（第二次构建应该复用所有文件）
  try {
    // 第一次构建
    deleteIndex(OPS_WIKI_PATH);
    buildAndSaveIndex(OPS_WIKI_PATH);
    
    // 第二次构建（应该全部复用）
    const startTime = Date.now();
    const index = buildIndex(OPS_WIKI_PATH);
    const elapsed = Date.now() - startTime;
    
    console.log(`  增量构建耗时: ${elapsed}ms`);
    
    assert(index !== null, 'Should build index');
    
    // 验证性能：增量更新应该很快（<1s）
    if (elapsed > 1000) {
      console.warn(`  警告: 增量更新耗时${elapsed}ms，可能需要优化`);
    }
    
    console.log(`✓ Test 4: 增量更新 (${elapsed}ms)`);
    passed++;
  } catch (e) {
    console.error('✗ Test 4 failed:', e.message);
    failed++;
  }
  
  // Test 5: 验证特定文件被正确索引
  try {
    const index = buildIndex(OPS_WIKI_PATH);
    
    // 查找mihomo-dns.md
    const mihomoDnsPath = Object.keys(index.files).find(p => p.includes('mihomo-dns.md'));
    assert(mihomoDnsPath, 'Should find mihomo-dns.md');
    
    const mihomoDns = index.files[mihomoDnsPath];
    assert(mihomoDns.title, 'Should have title');
    assert(Array.isArray(mihomoDns.tags), 'Should have tags array');
    assert(Array.isArray(mihomoDns.linksOut), 'Should have linksOut array');
    assert(mihomoDns.excerpt, 'Should have excerpt');
    
    console.log(`✓ Test 5: 验证mihomo-dns.md被正确索引`);
    console.log(`  标题: ${mihomoDns.title}`);
    console.log(`  出链: ${mihomoDns.linksOut.length}个`);
    passed++;
  } catch (e) {
    console.error('✗ Test 5 failed:', e.message);
    failed++;
  }
  
  // Test 6: 验证图谱构建
  try {
    const index = buildIndex(OPS_WIKI_PATH);
    
    assert(typeof index.graph === 'object', 'Should have graph');
    assert(typeof index.graph.inbound === 'object', 'Should have inbound links');
    
    const inboundCount = Object.keys(index.graph.inbound).length;
    console.log(`✓ Test 6: 图谱构建 (${inboundCount}个页面有入链)`);
    passed++;
  } catch (e) {
    console.error('✗ Test 6 failed:', e.message);
    failed++;
  }
  
  // Test 7: 强制重建
  try {
    const startTime = Date.now();
    const index = buildIndex(OPS_WIKI_PATH, { forceRebuild: true });
    const elapsed = Date.now() - startTime;
    
    console.log(`  强制重建耗时: ${elapsed}ms`);
    assert(index !== null, 'Should rebuild index');
    
    console.log(`✓ Test 7: 强制重建 (${elapsed}ms)`);
    passed++;
  } catch (e) {
    console.error('✗ Test 7 failed:', e.message);
    failed++;
  }
  
  // 清理
  deleteIndex(OPS_WIKI_PATH);
  
  // 总结
  console.log('\n' + '='.repeat(50));
  console.log(`测试完成: ${passed} 通过, ${failed} 失败`);
  console.log('='.repeat(50));
  
  process.exit(failed > 0 ? 1 : 0);
}

runTests();
