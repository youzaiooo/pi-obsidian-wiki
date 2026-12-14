/**
 * Markdown解析器：解析frontmatter、标题、双链、sources和摘要
 */

/**
 * 解析frontmatter（YAML格式）
 * @param {string} content - Markdown文件内容
 * @returns {{ frontmatter: object, bodyStart: number } | null}
 */
export function parseFrontmatter(content) {
  const match = content.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) {
    return null;
  }
  
  const yamlContent = match[1];
  const bodyStart = match[0].length;
  
  // 简单的YAML解析（只处理常见格式）
  const frontmatter = {};
  const lines = yamlContent.split('\n');
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    
    // 处理 key: value 格式
    const colonIndex = line.indexOf(':');
    if (colonIndex === -1) continue;
    
    const key = line.slice(0, colonIndex).trim();
    let value = line.slice(colonIndex + 1).trim();
    
    // 处理行内数组格式 [item1, item2]
    if (value.startsWith('[') && value.endsWith(']')) {
      const arrayContent = value.slice(1, -1);
      frontmatter[key] = arrayContent.split(',').map(item => item.trim());
      continue;
    }
    
    // 去除引号
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    
    // 处理数组（下一行开始的 - 项）
    if (value === '' && i + 1 < lines.length && lines[i + 1].trim().startsWith('-')) {
      const arrayItems = [];
      i++;
      while (i < lines.length && lines[i].trim().startsWith('-')) {
        let item = lines[i].trim().slice(1).trim();
        if ((item.startsWith('"') && item.endsWith('"')) ||
            (item.startsWith("'") && item.endsWith("'"))) {
          item = item.slice(1, -1);
        }
        arrayItems.push(item);
        i++;
      }
      i--; // 回退一行
      frontmatter[key] = arrayItems;
    } else {
      frontmatter[key] = value;
    }
  }
  
  return { frontmatter, bodyStart };
}

/**
 * 提取标题（支持#、##、###等）
 * @param {string} content - Markdown内容
 * @returns {Array<{level: number, text: string, line: number}>}
 */
export function extractHeadings(content) {
  const headings = [];
  const lines = content.split('\n');
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(/^(#{1,6})\s+(.+)$/);
    if (match) {
      headings.push({
        level: match[1].length,
        text: match[2].trim(),
        line: i + 1
      });
    }
  }
  
  return headings;
}

/**
 * 提取双链（[[page]]或[[page|alias]]）
 * @param {string} content - Markdown内容
 * @returns {Array<{target: string, alias?: string}>}
 */
export function extractWikiLinks(content) {
  const links = [];
  const regex = /\[\[([^\]]+)\]\]/g;
  let match;
  
  while ((match = regex.exec(content)) !== null) {
    const linkContent = match[1];
    const pipeIndex = linkContent.indexOf('|');
    
    if (pipeIndex !== -1) {
      // [[page|alias]]
      links.push({
        target: linkContent.slice(0, pipeIndex).trim(),
        alias: linkContent.slice(pipeIndex + 1).trim()
      });
    } else {
      // [[page]]
      links.push({
        target: linkContent.trim()
      });
    }
  }
  
  return links;
}

/**
 * 提取纯文本内容（去除frontmatter、代码块、链接等）
 * @param {string} content - Markdown内容
 * @param {number} bodyStart - 正文开始位置
 * @returns {string}
 */
export function extractPlainText(content, bodyStart = 0) {
  let text = content.slice(bodyStart);
  
  // 去除代码块
  text = text.replace(/```[\s\S]*?```/g, '');
  text = text.replace(/`[^`]+`/g, '');
  
  // 去除标题标记
  text = text.replace(/^#{1,6}\s+/gm, '');
  
  // 去除加粗和斜体
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/\*([^*]+)\*/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/_([^_]+)_/g, '$1');
  
  // 去除双链，保留显示文本
  text = text.replace(/\[\[([^\]|]+)(\|([^\]]+))?\]\]/g, (_, target, __, alias) => alias || target);
  
  // 去除Markdown链接
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  
  // 去除图片
  text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, '');
  
  // 去除HTML标签
  text = text.replace(/<[^>]+>/g, '');
  
  // 规范化空白
  text = text.replace(/\s+/g, ' ').trim();
  
  return text;
}

/**
 * 完整解析Markdown文件
 * @param {string} content - Markdown文件内容
 * @param {string} filePath - 文件路径（用于调试）
 * @returns {object}
 */
export function parseMarkdown(content, filePath = '') {
  // Normalize for indexing only. wiki_read returns the original Markdown.
  content = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  // 解析frontmatter
  const fmResult = parseFrontmatter(content);
  const frontmatter = fmResult?.frontmatter || {};
  const bodyStart = fmResult?.bodyStart || 0;
  
  // 提取标题
  const headings = extractHeadings(content.slice(bodyStart));
  
  // 提取双链
  const wikiLinks = extractWikiLinks(content);
  
  // 提取纯文本并截取前240字
  const plainText = extractPlainText(content, bodyStart);
  const excerpt = plainText.slice(0, 240);
  
  // 提取title（优先级：frontmatter.title > 第一个标题 > 文件名）
  let title = typeof frontmatter.title === 'string' && frontmatter.title.trim() ? frontmatter.title : '';
  if (!title && headings.length > 0) {
    title = headings[0].text;
  }
  if (!title && filePath) {
    const fileName = filePath.split('/').pop();
    title = fileName.replace(/\.md$/, '');
  }
  
  // 提取sources（可能是字符串或数组）
  let sources = [];
  if (frontmatter.sources) {
    if (Array.isArray(frontmatter.sources)) {
      sources = frontmatter.sources;
    } else if (typeof frontmatter.sources === 'string') {
      sources = [frontmatter.sources];
    }
  }
  
  // 提取tags（可能是字符串或数组）
  let tags = [];
  if (frontmatter.tags) {
    if (Array.isArray(frontmatter.tags)) {
      tags = frontmatter.tags;
    } else if (typeof frontmatter.tags === 'string') {
      // 逗号或空格分隔
      tags = frontmatter.tags.split(/[,\s]+/).filter(t => t);
    }
  }
  
  // 提取aliases
  let aliases = [];
  if (frontmatter.aliases) {
    if (Array.isArray(frontmatter.aliases)) {
      aliases = frontmatter.aliases;
    } else if (typeof frontmatter.aliases === 'string') {
      aliases = [frontmatter.aliases];
    }
  }
  
  return {
    title,
    frontmatter,
    headings,
    wikiLinks,
    sources,
    tags,
    aliases,
    excerpt,
    plainText: plainText.slice(0, 2000) // 保留前2000字用于全文搜索
  };
}
