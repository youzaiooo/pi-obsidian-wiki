#!/usr/bin/env node
/**
 * storage.mjs 单元测试
 */
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  getVaultHash,
  getIndexPath as storePath,
  writeIndex as storeWrite,
  readIndex as storeRead,
  validateIndex,
  loadIndex as storeLoad,
  deleteIndex as storeDelete,
  createEmptyIndex
} from '../src/index/storage.mjs';

// 测试用临时vault路径
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-wiki-storage-'));
process.on('exit', () => fs.rmSync(WORK_DIR, { recursive: true, force: true }));
const TEST_VAULT = path.join(WORK_DIR, 'vault');
const CACHE_BASE_DIR = path.join(WORK_DIR, 'cache');
const getIndexPath = vault => storePath(vault, CACHE_BASE_DIR);
const writeIndex = (vault, index) => storeWrite(vault, index, CACHE_BASE_DIR);
const readIndex = vault => storeRead(vault, CACHE_BASE_DIR);
const loadIndex = vault => storeLoad(vault, CACHE_BASE_DIR);
const deleteIndex = vault => storeDelete(vault, CACHE_BASE_DIR);

// 运行测试
function runTests() {
  console.log('开始运行storage.mjs单元测试...\n');
  
  let passed = 0;
  let failed = 0;
  
  // 清理：删除测试vault的缓存
  function cleanup() {
    const vaultHash = getVaultHash(TEST_VAULT);
    const cacheDir = path.join(CACHE_BASE_DIR, vaultHash);
    if (fs.existsSync(cacheDir)) {
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  }
  
  // Test 1: getVaultHash - 一致性
  try {
    const hash1 = getVaultHash(TEST_VAULT);
    const hash2 = getVaultHash(TEST_VAULT);
    assert.strictEqual(hash1, hash2, 'Hash should be consistent');
    assert.strictEqual(hash1.length, 16, 'Hash should be 16 chars');
    console.log('✓ Test 1: getVaultHash - 一致性');
    passed++;
  } catch (e) {
    console.error('✗ Test 1 failed:', e.message);
    failed++;
  }
  
  // Test 2: getVaultHash - 不同路径产生不同hash
  try {
    const hash1 = getVaultHash('/path/to/vault1');
    const hash2 = getVaultHash('/path/to/vault2');
    assert.notStrictEqual(hash1, hash2, 'Different paths should produce different hashes');
    console.log('✓ Test 2: getVaultHash - 不同路径产生不同hash');
    passed++;
  } catch (e) {
    console.error('✗ Test 2 failed:', e.message);
    failed++;
  }
  
  // Test 3: getIndexPath
  try {
    const indexPath = getIndexPath(TEST_VAULT);
    assert(indexPath.startsWith(CACHE_BASE_DIR + path.sep), 'Index path should be in cache dir');
    assert(indexPath.endsWith('index.json'), 'Index path should end with index.json');
    console.log('✓ Test 3: getIndexPath');
    passed++;
  } catch (e) {
    console.error('✗ Test 3 failed:', e.message);
    failed++;
  }
  
  // Test 4: createEmptyIndex
  try {
    const emptyIndex = createEmptyIndex(TEST_VAULT);
    assert.strictEqual(emptyIndex.version, 3);
    assert.strictEqual(typeof emptyIndex.vault, 'string');
    assert.strictEqual(typeof emptyIndex.vaultHash, 'string');
    assert.strictEqual(typeof emptyIndex.builtAt, 'string');
    assert(typeof emptyIndex.files === 'object');
    assert(typeof emptyIndex.graph === 'object');
    console.log('✓ Test 4: createEmptyIndex');
    passed++;
  } catch (e) {
    console.error('✗ Test 4 failed:', e.message);
    failed++;
  }
  
  // Test 5: writeIndex + readIndex
  try {
    cleanup();
    const testIndex = createEmptyIndex(TEST_VAULT);
    testIndex.files['test.md'] = {
      mtimeMs: 123456789,
      size: 100,
      title: 'Test'
    };
    
    writeIndex(TEST_VAULT, testIndex);
    const readResult = readIndex(TEST_VAULT);
    
    assert(readResult !== null, 'Should read index');
    assert.strictEqual(readResult.version, testIndex.version);
    assert.strictEqual(readResult.vault, testIndex.vault);
    assert.strictEqual(readResult.files['test.md'].title, 'Test');
    
    console.log('✓ Test 5: writeIndex + readIndex');
    passed++;
  } catch (e) {
    console.error('✗ Test 5 failed:', e.message);
    failed++;
  } finally {
    cleanup();
  }
  
  // Test 6: readIndex - 不存在的索引
  try {
    cleanup();
    const result = readIndex(TEST_VAULT);
    assert.strictEqual(result, null, 'Should return null for non-existent index');
    console.log('✓ Test 6: readIndex - 不存在的索引');
    passed++;
  } catch (e) {
    console.error('✗ Test 6 failed:', e.message);
    failed++;
  }
  
  // Test 7: validateIndex - 有效索引
  try {
    const validIndex = createEmptyIndex(TEST_VAULT);
    const validation = validateIndex(validIndex, TEST_VAULT);
    assert.strictEqual(validation.valid, true, 'Valid index should pass validation');
    console.log('✓ Test 7: validateIndex - 有效索引');
    passed++;
  } catch (e) {
    console.error('✗ Test 7 failed:', e.message);
    failed++;
  }
  
  // Test 8: validateIndex - 版本不匹配
  try {
    const invalidIndex = createEmptyIndex(TEST_VAULT);
    invalidIndex.version = 999;
    const validation = validateIndex(invalidIndex, TEST_VAULT);
    assert.strictEqual(validation.valid, false);
    assert(validation.reason.includes('version mismatch'));
    console.log('✓ Test 8: validateIndex - 版本不匹配');
    passed++;
  } catch (e) {
    console.error('✗ Test 8 failed:', e.message);
    failed++;
  }
  
  // Test 9: validateIndex - vault路径不匹配
  try {
    const invalidIndex = createEmptyIndex('/different/path');
    const validation = validateIndex(invalidIndex, TEST_VAULT);
    assert.strictEqual(validation.valid, false);
    assert(validation.reason.includes('Vault path mismatch'));
    console.log('✓ Test 9: validateIndex - vault路径不匹配');
    passed++;
  } catch (e) {
    console.error('✗ Test 9 failed:', e.message);
    failed++;
  }
  
  // Test 10: loadIndex - 完整流程
  try {
    cleanup();
    
    // 写入索引
    const testIndex = createEmptyIndex(TEST_VAULT);
    writeIndex(TEST_VAULT, testIndex);
    
    // 加载并验证
    const result = loadIndex(TEST_VAULT);
    assert.strictEqual(result.valid, true);
    assert(result.index !== null);
    assert.strictEqual(result.index.version, 3);
    
    console.log('✓ Test 10: loadIndex - 完整流程');
    passed++;
  } catch (e) {
    console.error('✗ Test 10 failed:', e.message);
    failed++;
  } finally {
    cleanup();
  }
  
  // Test 11: deleteIndex
  try {
    cleanup();
    
    // 写入索引
    const testIndex = createEmptyIndex(TEST_VAULT);
    writeIndex(TEST_VAULT, testIndex);
    
    // 验证存在
    assert(readIndex(TEST_VAULT) !== null);
    
    // 删除
    const deleted = deleteIndex(TEST_VAULT);
    assert.strictEqual(deleted, true);
    
    // 验证已删除
    assert.strictEqual(readIndex(TEST_VAULT), null);
    
    console.log('✓ Test 11: deleteIndex');
    passed++;
  } catch (e) {
    console.error('✗ Test 11 failed:', e.message);
    failed++;
  } finally {
    cleanup();
  }
  
  // Test 12: 原子写入 - 确保不会半写
  try {
    cleanup();
    
    const testIndex = createEmptyIndex(TEST_VAULT);
    
    // 模拟写入过程
    writeIndex(TEST_VAULT, testIndex);
    
    // 验证没有临时文件残留
    const indexPath = getIndexPath(TEST_VAULT);
    const cacheDir = path.dirname(indexPath);
    const files = fs.readdirSync(cacheDir);
    
    const tmpFiles = files.filter(f => f.includes('.tmp.'));
    assert.strictEqual(tmpFiles.length, 0, 'Should not leave temp files');
    
    console.log('✓ Test 12: 原子写入 - 无临时文件残留');
    passed++;
  } catch (e) {
    console.error('✗ Test 12 failed:', e.message);
    failed++;
  } finally {
    cleanup();
  }
  
  // 总结
  console.log('\n' + '='.repeat(50));
  console.log(`测试完成: ${passed} 通过, ${failed} 失败`);
  console.log('='.repeat(50));
  
  process.exit(failed > 0 ? 1 : 0);
}

runTests();
