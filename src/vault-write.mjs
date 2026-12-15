import fs from 'node:fs';
import path from 'node:path';
import { belongsToNestedVault, normalizeVaultPath, pageIsExcluded } from './vault-files.mjs';

const MAX_WRITE_BYTES = 4 * 1024 * 1024;

function insertUnderHeading(existing, heading, content) {
  const wanted = heading.trim().replace(/^#{1,6}\s+/u, '');
  const lines = existing.split(/\r?\n/u);
  const start = lines.findIndex(line => {
    const match = /^(#{1,6})[ \t]+(.+?)[ \t]*$/u.exec(line);
    return match && match[2].trim() === wanted;
  });
  const block = content.trim().split('\n');
  if (start < 0) {
    const prefix = existing.replace(/\s*$/u, '');
    return `${prefix}${prefix ? '\n\n' : ''}## ${wanted}\n\n${block.join('\n')}\n`;
  }
  const level = /^(#{1,6})/u.exec(lines[start])[1].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const match = /^(#{1,6})[ \t]+/u.exec(lines[i]);
    if (match && match[1].length <= level) { end = i; break; }
  }
  let insertAt = end;
  while (insertAt > start + 1 && lines[insertAt - 1].trim() === '') insertAt--;
  lines.splice(insertAt, 0, '', ...block, '');
  return lines.join('\n').replace(/\n{3,}/gu, '\n\n');
}

/**
 * Create or update a Markdown page in an Obsidian vault.
 * Existing pages are backed up under `.pi-wiki/backups/` before replacement.
 * @param {{ vaultRoot: string, relativePath: string, content: string,
 *   mode?: 'upsert' | 'create' | 'append' | 'section', heading?: string, excludePaths?: string[] }} options
 */
export function writeVaultPage({ vaultRoot, relativePath, content, mode = 'upsert', heading, excludePaths = [] }) {
  normalizeVaultPath(relativePath);
  if (!relativePath.endsWith('.md')) throw new Error('只支持写入库内 Markdown 文件（.md）');
  if (pageIsExcluded(relativePath, excludePaths)) throw new Error(`路径被排除：${relativePath}`);
  if (!['upsert', 'create', 'append', 'section'].includes(mode)) throw new Error(`未知写入模式：${mode}`);
  if (typeof content !== 'string' || !content.trim()) throw new Error('写入内容不能为空');
  if (Buffer.byteLength(content) > MAX_WRITE_BYTES) throw new Error(`单页内容超过 ${MAX_WRITE_BYTES} 字节上限`);
  if (mode === 'section' && (typeof heading !== 'string' || !heading.trim())) throw new Error('section 模式需要 heading');

  const root = fs.realpathSync(vaultRoot);
  if (belongsToNestedVault(root, relativePath)) throw new Error(`不能写入嵌套 Vault：${relativePath}`);
  const parts = relativePath.split('/');
  const target = path.join(root, relativePath);
  let parent = root;
  for (const part of parts.slice(0, -1)) {
    const next = path.join(parent, part);
    const stat = fs.lstatSync(next, { throwIfNoEntry: false });
    if (!stat) fs.mkdirSync(next);
    else if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`页面目录不是普通目录：${path.dirname(relativePath)}`);
    parent = next;
  }

  const current = fs.lstatSync(target, { throwIfNoEntry: false });
  let existing;
  if (current) {
    if (current.isSymbolicLink() || !current.isFile()) throw new Error(`目标不是普通文件：${relativePath}`);
    if (current.nlink !== 1) throw new Error(`拒绝修改多重硬链接文件：${relativePath}`);
    existing = fs.readFileSync(target, 'utf8');
  }
  if (mode === 'create' && existing !== undefined) throw new Error(`页面已存在：${relativePath}`);

  let next;
  if (existing === undefined) {
    next = mode === 'section' ? `## ${heading.trim()}\n\n${content.trim()}\n` : content;
  } else if (mode === 'append') {
    const base = existing.endsWith('\n') ? existing : `${existing}\n`;
    next = `${base}\n${content.trim()}\n`;
  } else if (mode === 'section') {
    next = insertUnderHeading(existing, heading, content);
  } else {
    next = content;
  }

  if (next === existing) return { status: 'unchanged', path: relativePath };

  let backup;
  if (existing !== undefined) {
    const backupFile = path.join(root, '.pi-wiki', 'backups', relativePath);
    fs.mkdirSync(path.dirname(backupFile), { recursive: true });
    fs.copyFileSync(target, backupFile);
    backup = path.relative(root, backupFile);
  }

  const temp = path.join(parent, `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
  const fd = fs.openSync(temp, 'wx', current ? current.mode & 0o777 : 0o644);
  try {
    fs.writeFileSync(fd, next);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(temp, target);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch {}
    throw error;
  }
  return { status: existing === undefined ? 'created' : 'updated', path: relativePath, ...(backup ? { backup } : {}) };
}
