import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const MAX_FILE = 1024 * 1024, MAX_FILES = 10000, MAX_TOTAL = 64 * 1024 * 1024;
const MAX_ENTRIES = 50000, MAX_DIRS = 5000, MAX_DEPTH = 32, MAX_MS = 30000, MAX_PATH = 4096;
let active = false; // One scan globally per loaded module; reject rather than queue unbounded work.
const inside = (root, p) => p !== root && !path.relative(root, p).startsWith('..' + path.sep) && path.relative(root, p) !== '..' && !path.isAbsolute(path.relative(root, p));
export function parseConfig(value, home = os.homedir()) {
  if (typeof value !== 'string' || !value.trim()) throw Error('WIKI_HOME 未配置');
  if (value.length > 16384) throw Error('WIKI_HOME 过长');
  const parts = value.split(',').map(s => s.trim());
  if (parts.length > 100 || parts.some(s => !s || (s !== '~' && !s.startsWith('~/') && !path.isAbsolute(s)) || /[\0\n\r]/.test(s))) throw Error('WIKI_HOME 路径无效，必须是绝对路径或 ~/ 路径，最多 100 个');
  return parts.map(s => path.resolve(s === '~' ? home : s.startsWith('~/') ? path.join(home, s.slice(2)) : s));
}
async function rootsFor(value, home, check) {
  const roots = [];
  for (const p of parseConfig(value, home)) {
    check(); const real = await fs.realpath(p); const st = await fs.stat(real);
    if (real.length > MAX_PATH) throw Error('库路径过长；本次无结果');
    if (!st.isDirectory()) throw Error('配置的库不是目录');
    await fs.access(real, constants.R_OK | constants.X_OK);
    if (roots.some(r => r.root === real || inside(r.root, real) || inside(real, r.root))) throw Error('库路径重复或嵌套');
    roots.push({ root: real, name: path.basename(real) });
  }
  return roots;
}
const fingerprint = st => `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.nlink}`;
async function readSafe(root, file, expected, check) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = await fs.realpath(`/proc/self/fd/${handle.fd}`);
    if (!inside(root, actual)) throw Error('文件越过库边界');
    const st = await handle.stat();
    if (!st.isFile() || st.nlink !== 1 || fingerprint(st) !== expected) throw Error('文件在扫描期间改变或存在多硬链接；本次无结果');
    if (st.size > MAX_FILE) return { large: true, size: st.size };
    const buffer = Buffer.alloc(MAX_FILE + 1); let used = 0;
    while (used < buffer.length) { check(); const { bytesRead } = await handle.read(buffer, used, buffer.length - used, used); if (!bytesRead) break; used += bytesRead; }
    if (fingerprint(await handle.stat()) !== expected) throw Error('文件在读取期间改变；本次无结果');
    if (used > MAX_FILE) return { large: true, size: used };
    return { text: buffer.subarray(0, used).toString('utf8'), size: used };
  } finally { await handle.close(); }
}
// Lowercase can expand UTF-16 (e.g. İ). Map the folded offset back to original code units.
function snippet(text, terms) {
  const low = text.toLowerCase();
  const positions = terms.map(t => low.indexOf(t)).filter(p => p >= 0);
  if (!positions.length) return text.slice(0, 320).replace(/[\u0000-\u001f\u007f]/g, ' ');
  const target = Math.min(...positions); let folded = 0, original = 0;
  for (const ch of text) { if (folded + ch.toLowerCase().length > target) break; folded += ch.toLowerCase().length; original += ch.length; }
  return text.slice(Math.max(0, original - 80), original + 240).replace(/[\u0000-\u001f\u007f]/g, ' ');
}
export class WikiSearch {
  constructor() { this.cache = new Map(); }
  async search(value, query, { limit = 10, home = os.homedir(), signal } = {}) {
    if (active) throw Error('已有搜索运行，拒绝并发请求；本次无结果');
    active = true;
    try {
      if (typeof query !== 'string' || !query.trim() || query.length > 200) throw Error('查询必须为 1–200 字符');
      if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw Error('limit 必须在 1–20 之间');
      const start = performance.now();
      const check = () => { signal?.throwIfAborted(); if (performance.now() - start > MAX_MS) throw Error('超过 30 秒扫描预算；本次无结果'); };
      const roots = await rootsFor(value, home, check);
      const terms = query.trim().toLowerCase().split(/\s+/u);
      const next = new Map(), hits = []; let total = 0;
      const stats = { files: 0, directories: 0, entries: 0, read: 0, reused: 0, large: 0, symlinks: 0, hiddenDirectories: 0, nonMarkdown: 0, bytesRead: 0, indexBytes: 0, elapsedMs: 0 };
      for (const {root, name} of roots) {
        const walk = async (dir, depth) => {
          check(); if (depth > MAX_DEPTH) throw Error('超过 32 层目录深度；本次无结果');
          if (++stats.directories > MAX_DIRS) throw Error('超过 5000 目录上限；本次无结果');
          const actual = await fs.realpath(dir);
          if (actual !== root && !inside(root, actual)) throw Error('目录越过库边界');
          const entries = []; const dh = await fs.opendir(dir);
          try {
            while (true) { check(); const entry = await dh.read(); if (!entry) break;
              if (++stats.entries > MAX_ENTRIES) throw Error('超过 50000 目录项上限；本次无结果');
              entries.push(entry);
            }
          } finally { await dh.close(); }
          entries.sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
          for (const entry of entries) {
            check();
            if (entry.isSymbolicLink()) { stats.symlinks++; continue; }
            const file = path.join(dir, entry.name);
            if (file.length > MAX_PATH) throw Error('路径过长；本次无结果');
            if (entry.isDirectory()) { if (entry.name.startsWith('.')) stats.hiddenDirectories++; else await walk(file, depth + 1); continue; }
            if (!entry.isFile() || !/\.md$/i.test(entry.name)) { stats.nonMarkdown++; continue; }
            if (++stats.files > MAX_FILES) throw Error('超过 10000 文件上限；本次无结果');
            const st = await fs.lstat(file); if (!st.isFile() || st.isSymbolicLink()) throw Error('文件在扫描期间改变');
            if (st.nlink !== 1) throw Error('发现多硬链接 Markdown 文件；本次无结果');
            await fs.access(file, constants.R_OK);
            const rel = path.relative(root, file), key = root + '\0' + rel, fp = fingerprint(st);
            let doc = this.cache.get(key);
            if (!doc || doc.fingerprint !== fp) {
              const result = await readSafe(root, file, fp, check); stats.read++; stats.bytesRead += result.large ? 0 : result.size;
              doc = { fingerprint: fp, text: result.text, large: result.large, size: result.size };
            } else stats.reused++;
            if (doc.large) { stats.large++; next.set(key, doc); continue; }
            stats.indexBytes += doc.size;
            if (stats.indexBytes > MAX_TOTAL) throw Error('索引正文超过 64 MiB；本次无结果');
            next.set(key, doc);
            const hay = (rel + '\n' + doc.text).toLowerCase();
            if (terms.every(t => hay.includes(t))) { total++; if (hits.length < limit) hits.push({ vault: name, vaultPath: root, path: rel, snippet: snippet(doc.text, terms) }); }
          }
        };
        await walk(root, 0);
      }
      check(); stats.elapsedMs = Math.round((performance.now() - start) * 100) / 100;
      this.cache = next;
      return { results: hits, total, truncated: total > limit, scopeComplete: stats.large === 0 && stats.symlinks === 0 && stats.hiddenDirectories === 0, exclusions: ['隐藏目录', '符号链接', '非 Markdown', '超过 1 MiB 的 Markdown'], stats };
    } finally { active = false; }
  }
}
