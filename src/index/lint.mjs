import path from 'node:path';
import { scheduler } from 'node:timers/promises';
import { readIndexMarkdown, walkVaultMarkdown } from './builder.mjs';
import { parseFrontmatter } from './parser.mjs';
import { belongsToNestedVault, normalizeVaultPath, pageIsExcluded } from '../vault-files.mjs';

const MAX_PAGES = 5000;
const MAX_DIRECTORIES = 20000;
const MAX_DIRECTORY_ENTRIES = 100000;
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_LINKS = 100000;
const MAX_IDENTITIES = 100000;
const MAX_ROWS = 50;
const MAX_REPORT_CHARS = 8000;
const MAX_CANDIDATES = 8;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

export function clipWikiDiagnostic(value, limit = 240) {
  const clean = value.replace(/\p{C}/gu, '\uFFFD');
  return clean.length <= limit ? clean : clean.slice(0, limit - 1).toWellFormed() + '…';
}

// Basic Markdown only: fence, indented code, common comments and paired inline code.
export function markdownForLinks(body, preserveOffsets = false) {
  const markers = /^ {0,3}(`{3,}|~{3,})|^( {4}|\t)|<!--|-->|%%|`+/gm;
  let inlineEnds;
  const previousRun = new Map();
  // Find same-length closers in one pass, without repeated lookahead from unmatched runs.
  for (const match of body.matchAll(markers)) {
    const [token, fence] = match;
    if (fence) previousRun.clear();
    else if (token.startsWith('`')) {
      const previous = previousRun.get(token.length);
      if (previous !== undefined) {
        inlineEnds ??= new Uint32Array(body.length);
        inlineEnds[previous] = match.index + token.length;
      }
      previousRun.set(token.length, match.index);
    }
  }

  const visible = [];
  let cursor = 0;
  let fence;
  let commentEnd;
  let hiddenAt;
  const hideFrom = index => {
    visible.push(body.slice(cursor, index));
    if (!preserveOffsets) visible.push('\n');
    hiddenAt = index;
  };
  const endHidden = index => {
    if (preserveOffsets) visible.push(body.slice(hiddenAt, index).replace(/[^\n]/gu, value => ' '.repeat(value.length)));
    hiddenAt = undefined;
    cursor = index;
  };
  const lineEnd = () => {
    const end = body.indexOf('\n', markers.lastIndex);
    return end < 0 ? body.length : end;
  };
  for (let match; (match = markers.exec(body));) {
    const [token, fenceMarker, indent] = match;
    if (fence) {
      if (fenceMarker?.[0] === fence[0] && fenceMarker.length >= fence.length &&
          !body.slice(markers.lastIndex, lineEnd()).trim()) {
        endHidden(markers.lastIndex = lineEnd());
        fence = undefined;
      }
    } else if (commentEnd) {
      if (token === commentEnd) {
        endHidden(markers.lastIndex);
        commentEnd = undefined;
      }
    } else if (fenceMarker) {
      hideFrom(match.index);
      fence = fenceMarker;
      markers.lastIndex = lineEnd();
    } else if (indent) {
      hideFrom(match.index);
      endHidden(markers.lastIndex = lineEnd());
    } else if (token === '<!--' || token === '%%') {
      hideFrom(match.index);
      commentEnd = token === '<!--' ? '-->' : token;
    } else if (inlineEnds?.[match.index]) {
      hideFrom(match.index);
      endHidden(markers.lastIndex = inlineEnds[match.index]);
    }
  }
  if (!fence && !commentEnd) visible.push(body.slice(cursor));
  else if (preserveOffsets) endHidden(body.length);
  return visible.join('');
}

function addIdentity(names, name, file) {
  if (!name) return;
  let candidates = names.get(name);
  if (!candidates) names.set(name, candidates = new Set());
  candidates.add(file);
}

function parseTarget(raw, from, excludes, nested) {
  const pipe = raw.indexOf('|');
  const target = (pipe === -1 ? raw : raw.slice(0, pipe)).trim();
  const hash = target.indexOf('#');
  const page = (hash === -1 ? target : target.slice(0, hash)).trim();
  if ((hash !== -1 && (!target.slice(hash + 1).trim() || target.slice(hash + 1).trim().startsWith('^'))) ||
      /[\\:%?\[\]\p{C}]/u.test(page) || page.startsWith('/') || page.startsWith('^') ||
      (path.posix.extname(page) && !page.endsWith('.md'))) return undefined;
  if (!page) return hash === 0 ? { target, file: from, section: true } : undefined;
  if (!page.includes('/')) {
    const name = page.replace(/\.md$/, '');
    return name && !name.startsWith('.') ? { target, name, section: hash !== -1 } : undefined;
  }
  if (page.includes('//') || page.endsWith('/') || page.endsWith('/.') || page.endsWith('/..')) return undefined;
  const relative = page.startsWith('./') || page.startsWith('../');
  if (!relative && page.split('/').some(part => part === '.' || part === '..')) return undefined;
  const joined = relative ? path.posix.normalize(path.posix.join(path.posix.dirname(from), page)) : page;
  if (joined === '..' || joined.startsWith('../')) return undefined;
  if (joined === '.' || joined.endsWith('/')) return undefined;
  const file = normalizeVaultPath(joined.endsWith('.md') ? joined : joined + '.md');
  if (pageIsExcluded(file, excludes)) return undefined;
  for (let dir = path.posix.dirname(file); dir !== '.'; dir = path.posix.dirname(dir)) {
    if (nested.has(dir)) return undefined;
  }
  return { target, file, section: hash !== -1 };
}

function scanLimit() {
  return Object.assign(new Error('超过 Wiki lint 扫描上限，未生成诊断'), { code: 'SCAN_LIMIT' });
}

function scopeChanged() {
  return Object.assign(new Error('Wiki lint 扫描期间库范围发生变化'), { code: 'SCOPE_CHANGED' });
}

class LintReport {
  counts = { broken: 0, ambiguous: 0, duplicate: 0, orphan: 0 };
  findings = [];
  truncated = false;
  #chars = 0;
  #atLimit = false;

  #clip(value) {
    const clipped = clipWikiDiagnostic(value);
    if (clipped.length < value.length) this.truncated = true;
    return clipped;
  }

  add(kind, { path: file, target, name, candidates }) {
    this.counts[kind]++;
    if (this.#atLimit || this.findings.length >= MAX_ROWS) {
      this.truncated = true;
      return;
    }
    const row = { kind };
    if (file !== undefined) row.path = this.#clip(file);
    if (target !== undefined) row.target = this.#clip(target);
    if (name !== undefined) row.name = this.#clip(name);
    if (candidates) {
      row.candidateCount = candidates.size;
      if (candidates.size > MAX_CANDIDATES) this.truncated = true;
      // Sets are filled in sorted path order. Do not copy all candidates for an ambiguous link.
      row.candidates = [];
      for (const candidate of candidates) {
        if (row.candidates.length === MAX_CANDIDATES) break;
        row.candidates.push(this.#clip(candidate));
      }
    }
    const length = JSON.stringify(row).length + 1;
    if (this.#chars + length > MAX_REPORT_CHARS) {
      this.truncated = this.#atLimit = true;
      return;
    }
    this.findings.push(row);
    this.#chars += length;
  }
}

/** Scope and file changes detected during reads fail closed; this is not an atomic filesystem view.
 * @param {string} root
 * @param {{excludePaths?: string[], signal?: AbortSignal, maxDirectoryEntries?: number}} options */
export async function lintWikiVault(root, { excludePaths = [], signal, maxDirectoryEntries = MAX_DIRECTORY_ENTRIES } = {}) {
  signal?.throwIfAborted();
  const pages = new Map();
  const nested = new Set();
  let directories = 0;
  let bytes = 0;
  for (const entry of walkVaultMarkdown(root, excludePaths, signal, maxDirectoryEntries)) {
    if (entry.kind === 'checkpoint') {
      await scheduler.yield();
      signal?.throwIfAborted();
      continue;
    }
    if (entry.kind === 'nested') nested.add(entry.path);
    if (entry.kind === 'directory' && ++directories > MAX_DIRECTORIES) throw scanLimit();
    if (entry.kind !== 'page') continue;
    bytes += entry.stat.size;
    if (pages.size >= MAX_PAGES || bytes > MAX_BYTES) throw scanLimit();
    pages.set(entry.path, entry.stat);
  }
  const files = [...pages.keys()].sort(compare);
  const names = new Map();
  const targets = new Map();
  let skippedLinks = 0;
  let uncheckedSections = 0;
  let linkCount = 0;
  let identityCount = 0;
  for (let i = 0; i < files.length; i++) {
    if (i % 32 === 0) await scheduler.yield();
    signal?.throwIfAborted();
    const file = files[i];
    if (belongsToNestedVault(root, file)) throw scopeChanged();
    const { content } = readIndexMarkdown(root, file, pages.get(file));
    if (belongsToNestedVault(root, file)) throw scopeChanged();
    const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const fm = parseFrontmatter(normalized);
    const aliases = fm?.frontmatter.aliases;
    addIdentity(names, path.posix.basename(file, '.md'), file);
    for (const alias of Array.isArray(aliases) ? aliases : typeof aliases === 'string' ? [aliases] : []) {
      if (++identityCount > MAX_IDENTITIES) throw scanLimit();
      addIdentity(names, alias.trim().replace(/^("|')(.*)\1$/, '$2'), file);
    }
    const links = new Map();
    const body = markdownForLinks(normalized.slice(fm?.bodyStart ?? 0));
    for (const [, raw] of body.matchAll(/(?<![\\!\[])\[\[([^\[\]\n]+)\]\](?!\])/g)) {
      if (++linkCount > MAX_LINKS) throw scanLimit();
      const parsed = parseTarget(raw, file, excludePaths, nested);
      if (parsed) links.set(parsed.target, parsed);
      else skippedLinks++;
    }
    targets.set(file, links);
  }

  const report = new LintReport();
  const inbound = new Set();
  for (let i = 0; i < files.length; i++) {
    if (i % 32 === 0) await scheduler.yield();
    signal?.throwIfAborted();
    const file = files[i];
    const links = targets.get(file);
    for (const key of [...links.keys()].sort(compare)) {
      const { target, name, file: exact, section } = links.get(key);
      const candidates = name === undefined ? undefined : names.get(name);
      if (candidates?.size > 1) {
        report.add('ambiguous', { path: file, target, candidates });
        continue;
      }
      const destination = exact && pages.has(exact) ? exact : candidates?.values().next().value;
      if (!destination) report.add('broken', { path: file, target });
      else {
        if (section) uncheckedSections++;
        if (destination !== file) inbound.add(destination);
      }
    }
  }
  for (const name of [...names.keys()].sort(compare)) {
    const candidates = names.get(name);
    if (candidates.size > 1) report.add('duplicate', { name, candidates });
  }
  for (const file of files) {
    signal?.throwIfAborted();
    if (belongsToNestedVault(root, file)) throw scopeChanged();
    if (!inbound.has(file)) report.add('orphan', { path: file });
  }
  signal?.throwIfAborted();
  return {
    status: 'success', freshness: 'point-in-time-unverified', pages: files.length,
    nestedVaultsSkipped: nested.size, skippedLinks, uncheckedSections, counts: report.counts,
    findings: report.findings, truncated: report.truncated,
  };
}
