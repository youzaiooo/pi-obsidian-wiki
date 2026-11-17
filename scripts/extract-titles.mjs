#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 提取frontmatter的title或第一个#标题
function extractTitle(content, filepath) {
  // 尝试提取frontmatter
  const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/);
  if (frontmatterMatch) {
    const titleMatch = frontmatterMatch[1].match(/^title:\s*["']?(.+?)["']?$/m);
    if (titleMatch) {
      return titleMatch[1].trim();
    }
  }
  
  // 尝试提取第一个#标题
  const h1Match = content.match(/^#\s+(.+)$/m);
  if (h1Match) {
    return h1Match[1].trim();
  }
  
  // 使用文件名
  return path.basename(filepath, '.md');
}

// 提取所有##标题（小标题）
function extractH2Headings(content) {
  const matches = content.matchAll(/^##\s+(.+)$/gm);
  return Array.from(matches).map(m => m[1].trim());
}

// 递归遍历目录
function walkDir(dir, results = []) {
  const files = fs.readdirSync(dir);
  
  for (const file of files) {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    
    if (stat.isDirectory()) {
      // 跳过一些目录
      if (file.startsWith('.') || file === 'raw' || file === '@eaDir') {
        continue;
      }
      walkDir(fullPath, results);
    } else if (file.endsWith('.md')) {
      const content = fs.readFileSync(fullPath, 'utf-8');
      const relativePath = fullPath.replace(/.*\/wiki\//, '');
      const title = extractTitle(content, fullPath);
      const h2Headings = extractH2Headings(content);
      
      results.push({
        path: relativePath,
        title,
        h2Headings: h2Headings.slice(0, 3) // 只取前3个
      });
    }
  }
  
  return results;
}

const opsWiki = walkDir('/home/hermes/wiki/ops-wiki');
const sekhmetWiki = walkDir('/home/hermes/wiki/sekhmet-wiki');

console.log(JSON.stringify({ opsWiki, sekhmetWiki }, null, 2));
