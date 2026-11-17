#!/usr/bin/env node
/**
 * parser.mjs 单元测试
 */
import assert from 'assert';
import {
  parseFrontmatter,
  extractHeadings,
  extractWikiLinks,
  extractPlainText,
  parseMarkdown
} from '../src/index/parser.mjs';

// 测试用例
const testCases = {
  // 1. frontmatter解析
  frontmatterBasic: `---
title: Test Page
tags: [test, example]
sources:
  - source1
  - source2
---

Content here.`,

  // 2. 无frontmatter
  noFrontmatter: `# Heading

Just content.`,

  // 3. 标题
  headings: `# H1
## H2
### H3
Content
#### H4`,

  // 4. 双链
  wikiLinks: `Link to [[page1]] and [[page2|Page Two]].
Also [[another-page]].`,

  // 5. 完整示例
  fullExample: `---
title: mihomo DNS 配置
tags: [dns, configuration]
aliases: [mihomo-dns]
sources: [sources/SRC-2026-11-16-016]
---

# mihomo DNS 配置

这是关于mihomo DNS的配置说明。

## 完整示例

参考 [[mihomo-rules]] 和 [[mihomo-sniff|域名嗅探]]。

\`\`\`yaml
dns:
  enable: true
\`\`\`

更多内容...`,
};

// 运行测试
function runTests() {
  console.log('开始运行parser.mjs单元测试...\n');
  
  let passed = 0;
  let failed = 0;
  
  // Test 1: parseFrontmatter - 基本解析
  try {
    const result = parseFrontmatter(testCases.frontmatterBasic);
    assert(result !== null, 'Should parse frontmatter');
    assert.strictEqual(result.frontmatter.title, 'Test Page');
    assert(Array.isArray(result.frontmatter.tags));
    assert.strictEqual(result.frontmatter.tags.length, 2);
    assert(Array.isArray(result.frontmatter.sources));
    assert.strictEqual(result.frontmatter.sources.length, 2);
    assert(result.bodyStart > 0);
    console.log('✓ Test 1: parseFrontmatter - 基本解析');
    passed++;
  } catch (e) {
    console.error('✗ Test 1 failed:', e.message);
    failed++;
  }
  
  // Test 2: parseFrontmatter - 无frontmatter
  try {
    const result = parseFrontmatter(testCases.noFrontmatter);
    assert.strictEqual(result, null);
    console.log('✓ Test 2: parseFrontmatter - 无frontmatter');
    passed++;
  } catch (e) {
    console.error('✗ Test 2 failed:', e.message);
    failed++;
  }
  
  // Test 3: extractHeadings
  try {
    const headings = extractHeadings(testCases.headings);
    assert.strictEqual(headings.length, 4);
    assert.strictEqual(headings[0].level, 1);
    assert.strictEqual(headings[0].text, 'H1');
    assert.strictEqual(headings[1].level, 2);
    assert.strictEqual(headings[1].text, 'H2');
    assert.strictEqual(headings[3].level, 4);
    console.log('✓ Test 3: extractHeadings');
    passed++;
  } catch (e) {
    console.error('✗ Test 3 failed:', e.message);
    failed++;
  }
  
  // Test 4: extractWikiLinks - 简单链接
  try {
    const links = extractWikiLinks('[[page1]] and [[page2]]');
    assert.strictEqual(links.length, 2);
    assert.strictEqual(links[0].target, 'page1');
    assert.strictEqual(links[0].alias, undefined);
    console.log('✓ Test 4: extractWikiLinks - 简单链接');
    passed++;
  } catch (e) {
    console.error('✗ Test 4 failed:', e.message);
    failed++;
  }
  
  // Test 5: extractWikiLinks - 带别名
  try {
    const links = extractWikiLinks('[[page|Page Alias]]');
    assert.strictEqual(links.length, 1);
    assert.strictEqual(links[0].target, 'page');
    assert.strictEqual(links[0].alias, 'Page Alias');
    console.log('✓ Test 5: extractWikiLinks - 带别名');
    passed++;
  } catch (e) {
    console.error('✗ Test 5 failed:', e.message);
    failed++;
  }
  
  // Test 6: extractWikiLinks - 混合
  try {
    const links = extractWikiLinks(testCases.wikiLinks);
    assert.strictEqual(links.length, 3);
    assert.strictEqual(links[1].target, 'page2');
    assert.strictEqual(links[1].alias, 'Page Two');
    console.log('✓ Test 6: extractWikiLinks - 混合');
    passed++;
  } catch (e) {
    console.error('✗ Test 6 failed:', e.message);
    failed++;
  }
  
  // Test 7: extractPlainText
  try {
    const text = extractPlainText('# Title\n\nSome **bold** text with [[link]].');
    assert(text.includes('Some'));
    assert(text.includes('bold'));
    assert(text.includes('link'));
    assert(!text.includes('#'));
    assert(!text.includes('**'));
    console.log('✓ Test 7: extractPlainText');
    passed++;
  } catch (e) {
    console.error('✗ Test 7 failed:', e.message);
    failed++;
  }
  
  // Test 8: parseMarkdown - 完整解析
  try {
    const result = parseMarkdown(testCases.fullExample, 'test.md');
    assert.strictEqual(result.title, 'mihomo DNS 配置');
    assert(Array.isArray(result.tags));
    assert.strictEqual(result.tags.length, 2);
    assert(Array.isArray(result.aliases));
    assert.strictEqual(result.aliases[0], 'mihomo-dns');
    assert(Array.isArray(result.sources));
    assert.strictEqual(result.sources.length, 1);
    assert.strictEqual(result.headings.length, 2);
    assert.strictEqual(result.wikiLinks.length, 2);
    assert.strictEqual(result.wikiLinks[0].target, 'mihomo-rules');
    assert.strictEqual(result.wikiLinks[1].target, 'mihomo-sniff');
    assert.strictEqual(result.wikiLinks[1].alias, '域名嗅探');
    assert(result.excerpt.length > 0);
    assert(result.excerpt.length <= 240);
    console.log('✓ Test 8: parseMarkdown - 完整解析');
    passed++;
  } catch (e) {
    console.error('✗ Test 8 failed:', e.message);
    failed++;
  }
  
  // Test 9: parseMarkdown - 无frontmatter，从标题提取title
  try {
    const result = parseMarkdown(testCases.noFrontmatter, 'test.md');
    assert.strictEqual(result.title, 'Heading');
    console.log('✓ Test 9: parseMarkdown - 从标题提取title');
    passed++;
  } catch (e) {
    console.error('✗ Test 9 failed:', e.message);
    failed++;
  }
  
  // Test 10: parseMarkdown - 无标题，从文件名提取title
  try {
    const result = parseMarkdown('Just content.', 'my-page.md');
    assert.strictEqual(result.title, 'my-page');
    console.log('✓ Test 10: parseMarkdown - 从文件名提取title');
    passed++;
  } catch (e) {
    console.error('✗ Test 10 failed:', e.message);
    failed++;
  }
  
  // 总结
  console.log('\n' + '='.repeat(50));
  console.log(`测试完成: ${passed} 通过, ${failed} 失败`);
  console.log('='.repeat(50));
  
  process.exit(failed > 0 ? 1 : 0);
}

runTests();
