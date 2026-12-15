import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { digest, withIngestStore } from './ingest-store.mjs';
import { escapeMarkdown, openBody, readSource } from './ingest.mjs';
import { invalidSourceText } from './ingest-extract.mjs';
import { MAX_PAGE_BYTES, openVaultFile, pageIsExcluded, readVaultFile, sameFile } from './vault-files.mjs';
import { parseFrontmatter } from './index/parser.mjs';

export const DEFAULT_BATCH_SIZE = 3;
export const MAX_BATCH_SIZE = 5;
export const SYNTHESIS_MAX_CHARS = 24_000;

const text = { type: 'string', minLength: 1 };
const list = items => ({ type: 'array', items });
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, properties, required });
export const SYNTHESIS_SCHEMA = object({
  summary: text,
  key_takeaways: list(text),
  entities: list(object({ title: text, description: { type: 'string' } })),
  concepts: list(object({ title: text, definition: { type: 'string' } })),
  quotes: list(object({ text, attribution: { type: 'string' } }, ['text'])),
  contradictions: list(text),
}, ['summary', 'key_takeaways', 'entities', 'concepts']);

const normalize = value => value.replace(/\r\n?/gu, '\n');
function validateSynthesis(data, excerpt) {
  function valid(schema, value) {
    if (schema.type === 'string') return typeof value === 'string' && (!schema.minLength || !!value.trim()) &&
      !invalidSourceText(value);
    if (schema.type === 'array') return Array.isArray(value) && value.every(item => valid(schema.items, item));
    return value && typeof value === 'object' && !Array.isArray(value) && schema.required.every(key => Object.hasOwn(value, key)) &&
      Object.entries(value).every(([key, item]) => Object.hasOwn(schema.properties, key) && valid(schema.properties[key], item));
  }
  if (!valid(SYNTHESIS_SCHEMA, data)) throw new Error('模型未返回有效的结构化整理');
  for (const quote of data.quotes ?? []) {
    if (!normalize(excerpt).includes(normalize(quote.text))) throw new Error('引用必须是本次覆盖范围内的精确摘录');
  }
  return data;
}

const plain = value => escapeMarkdown(normalize(value).replace(/\n/gu, ' '))
  .replace(/([a-z][a-z0-9+.-]*):(?=\/\/)/giu, '$1&#58;')
  .replace(/\bwww\./giu, match => match.slice(0, -1) + '&#46;');
const prose = value => normalize(value.trim()).split(/\n\s*\n/u).map(plain).join('\n\n');
const wikiLink = file => `[[${file.slice(0, -3)}]]`;
const canonicalTitle = title => title.normalize('NFKC').toLowerCase().trim();
export function canonicalSlug(title) {
  const normalized = canonicalTitle(title);
  const slug = normalized.replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-|-$/gu, '');
  return slug && Buffer.byteLength(slug) <= 180 ? slug : digest(normalized);
}

const recordId = (sourceId, offset) => digest(JSON.stringify([sourceId, offset]));
function usable(source) {
  return !source.extractionStatus || source.extractionStatus === 'success';
}

/** Hash the complete body before exposing a range. Only the bounded window is retained. */
async function readWindow(source, offset, maxChars, signal) {
  signal?.throwIfAborted();
  if (!usable(source)) throw new Error(`来源提取状态为 ${source.extractionStatus}，无法合成`);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= source.bytes) throw new Error('来源字节偏移无效');
  if (!Number.isSafeInteger(maxChars) || maxChars < 2 || maxChars > SYNTHESIS_MAX_CHARS) throw new Error('合成字符数超出允许范围');
  const body = source.version === 1 ? undefined : openBody(source);
  async function* chunks() {
    if (!body) { yield Buffer.from(source.text); return; }
    const buffer = Buffer.alloc(64 * 1024);
    const read = (at) => new Promise((resolve, reject) => fs.read(body.fd, buffer, 0, buffer.length, at,
      (error, bytes) => error ? reject(error) : resolve(bytes)));
    for (let at = 0; at < source.bytes;) {
      signal?.throwIfAborted();
      const bytes = await read(at);
      if (!bytes) throw new Error('来源正文不完整');
      yield buffer.subarray(0, bytes);
      at += bytes;
    }
  }
  const hash = createHash('sha256');
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let position = 0;
  let excerpt = '';
  function append(value) {
    if (excerpt.length >= maxChars) return;
    excerpt += value.slice(0, maxChars - excerpt.length);
  }
  try {
    for await (const chunk of chunks()) {
      signal?.throwIfAborted();
      hash.update(chunk);
      const start = Math.max(0, offset - position);
      if (start < chunk.length && excerpt.length < maxChars) append(decoder.decode(chunk.subarray(start), { stream: true }));
      position += chunk.length;
    }
    if (excerpt.length < maxChars) append(decoder.decode());
    signal?.throwIfAborted();
    body?.check();
  } finally {
    if (body) fs.closeSync(body.fd);
  }
  if (hash.digest('hex') !== source.sha256 || position !== source.bytes) throw new Error('来源正文校验失败');
  if (/[\uD800-\uDBFF]$/u.test(excerpt)) excerpt = excerpt.slice(0, -1);
  const end = offset + Buffer.byteLength(excerpt);
  if (end === offset) throw new Error('当前资料段为空');
  return { text: excerpt, coverage: { start: offset, end, totalBytes: source.bytes, chars: excerpt.length, complete: offset === 0 && end === source.bytes }, stat: body?.stat };
}

const front = (kind, title, id, extra = '') => `---\ntype: ${kind}\ntitle: ${JSON.stringify(title.replace(/[\r\n]/gu, ' '))}\nsources:\n  - ${id}\n${extra}---\n\n`;
function makePages(source, coverage, synthesis, language) {
  const id = source.id;
  const summary = coverage.complete ? `sources/${id}.md` : `sources/${id}-${coverage.start}.md`;
  const related = new Map();
  const sections = { entity: [], concept: [] };
  for (const [kind, folder, entries, field] of [['entity', 'entities', synthesis.entities, 'description'], ['concept', 'concepts', synthesis.concepts, 'definition']]) {
    for (const entry of entries) {
      const file = `${folder}/${canonicalSlug(entry.title)}.md`;
      const canonical = canonicalTitle(entry.title);
      if (related.has(file)) {
        if (related.get(file).canonical !== canonical) throw new Error(`不同标题映射到同一页面：${file}`);
        continue;
      }
      const link = wikiLink(summary);
      const updateBody = `- ${link} · ${plain(entry[field])}`;
      related.set(file, { path: file, canonical, primary: false, updateHeading: '来源', updateBody, updateLink: link,
        body: front(kind, entry.title, id) + `# ${plain(entry.title)}\n\n${prose(entry[field])}\n\n## 来源\n\n- ${link}\n` });
      sections[kind].push(`- ${wikiLink(file)} · ${plain(entry[field])}`);
    }
  }
  const title = source.title || (source.mode === 'file' ? path.basename(source.locator) : `来源 ${id.slice(0, 12)}`);
  const lines = [front('source', title, id, `source_id: ${id}\nstatus: ${coverage.complete ? 'ingested' : 'partial'}\n`),
    `# ${plain(title)}`, '', '## 摘要', '', prose(synthesis.summary), '', '## 关键结论', '', ...synthesis.key_takeaways.map(item => `- ${plain(item)}`),
    '', '## 实体', '', ...sections.entity, '', '## 概念', '', ...sections.concept,
    '', '## 引用', '', ...(synthesis.quotes ?? []).map(item => `> ${plain(item.text)}${item.attribution ? ` — ${plain(item.attribution)}` : ''}`),
    '', '## 矛盾与张力', '', ...(synthesis.contradictions ?? []).map(item => `- 待核实 · ${plain(item)}`),
    '', '## 来源与覆盖范围', '', `- 来源 ID \`${id}\``, `- 提取正文 SHA-256 \`${source.sha256}\``,
    `- 捕获时间 ${source.capturedAt} · ${source.format ?? source.mode}`,
    `- 提取正文 UTF-8 字节 [${coverage.start}, ${coverage.end}) / ${coverage.totalBytes}${coverage.complete ? '（全文）' : '（区段）'}`,
    ...(language ? [`- 整理语言 ${plain(language)}`] : []), ''];
  const pages = [...related.values(), { path: summary, body: lines.join('\n'), primary: true }];
  for (const page of pages) if (Buffer.byteLength(page.body) > MAX_PAGE_BYTES) throw new Error(`生成页超过写入上限：${page.path}`);
  return pages;
}

/** @param {{vaultRoot: string, excludePaths: string[]}} scope @param {string} file @param {string} [expectedTitle] */
export function existingPage(scope, file, expectedTitle) {
  if (pageIsExcluded(file, scope.excludePaths)) throw new Error(`页面路径被排除：${file}`);
  const folder = path.join(scope.vaultRoot, path.dirname(file));
  const dir = fs.lstatSync(folder, { throwIfNoEntry: false });
  if (!dir) return false;
  if (!dir.isDirectory() || fs.realpathSync(folder) !== folder || ['.pi-wiki', '.obsidian'].some(marker => fs.lstatSync(path.join(folder, marker), { throwIfNoEntry: false }))) {
    throw new Error(`页面目录不安全：${file}`);
  }
  if (!fs.lstatSync(path.join(scope.vaultRoot, file), { throwIfNoEntry: false })) return false;
  const body = openVaultFile(scope.vaultRoot, file);
  fs.closeSync(body.fd);
  if (expectedTitle !== undefined) {
    const { content } = readVaultFile(scope.vaultRoot, file, MAX_PAGE_BYTES, body.stat);
    const normalized = content.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n');
    const meta = parseFrontmatter(normalized);
    const title = meta?.frontmatter.title ?? /^#\s+(.+)$/mu.exec(normalized.slice(meta?.bodyStart ?? 0))?.[1];
    if (typeof title === 'string' && canonicalTitle(title) !== canonicalTitle(expectedTitle)) throw new Error(`同名路径已有不同标题：${file}`);
  }
  return true;
}

function matchesPage(scope, page) {
  const current = openVaultFile(scope.vaultRoot, page.path);
  try {
    const data = Buffer.alloc(Buffer.byteLength(page.body));
    if (current.stat.size !== data.length) return false;
    let offset = 0;
    while (offset < data.length) {
      const bytes = fs.readSync(current.fd, data, offset, data.length - offset, offset);
      if (!bytes) return false;
      offset += bytes;
    }
    current.check();
    return data.equals(Buffer.from(page.body));
  } finally { fs.closeSync(current.fd); }
}

function updateAlreadyPresent(scope, page) {
  if (!page.updateLink) return false;
  const { content } = readVaultFile(scope.vaultRoot, page.path, MAX_PAGE_BYTES);
  return content.includes(page.updateLink);
}

export function createIngestBatch({ agentDir, getScope }) {
  const access = (scope, create, use) => withIngestStore(agentDir, scope, create, use);
  function checkScope(scope, signal) {
    signal?.throwIfAborted();
    if (JSON.stringify(getScope()) !== JSON.stringify(scope)) throw new Error('摄取作用域已变化');
  }
  function current(store, id, scope, signal) {
    const source = readSource(store, id);
    return { source, offset: progress(store, source, scope, signal) };
  }
  function draftFor(store, source, offset) {
    const draft = store.read('synthesis', recordId(source.id, offset));
    if (!draft) return undefined;
    if (draft.sourceId !== source.id || draft.sourceHash !== source.sha256 || draft.coverage?.start !== offset ||
      !Number.isSafeInteger(draft.coverage.end) || draft.coverage.end <= offset || draft.coverage.end > source.bytes ||
      draft.coverage.totalBytes !== source.bytes || draft.coverage.complete !== (offset === 0 && draft.coverage.end === source.bytes) ||
      draft.payloadHash !== digest(JSON.stringify([draft.coverage, draft.language, draft.data]))) throw new Error('整理草稿校验失败');
    return draft;
  }
  function committed(store, source, offset, scope) {
    const receipt = store.read('ingest', recordId(source.id, offset));
    if (!receipt) return undefined;
    const draft = draftFor(store, source, offset);
    if (!draft || receipt.payloadHash !== draft.payloadHash) throw new Error('摄取收据校验失败');
    if (scope && !pagesFor(store, source, draft).every(page => existingPage(scope, page.path))) return undefined;
    return draft;
  }
  function pagesFor(store, source, draft) {
    const pages = makePages(source, draft.coverage, draft.data, draft.language);
    const { start, end } = draft.coverage;
    if (start === 0 || end !== source.bytes) return pages;
    let earlierCount = 0;
    for (let offset = 0; offset < start;) {
      const earlier = committed(store, source, offset);
      if (!earlier || earlier.coverage.end > start) throw new Error('来源此前的区段尚未全部提交');
      earlierCount++;
      offset = earlier.coverage.end;
    }
    const title = source.title || `来源 ${source.id.slice(0, 12)}`;
    pages.push({ path: `sources/${source.id}.md`, primary: true,
      body: front('source', title, source.id, `source_id: ${source.id}\nstatus: ingested\n`) +
        `# ${plain(title)}\n\n全部 UTF-8 字节已有区段整理。来源 ID \`${source.id}\`，正文 SHA-256 \`${source.sha256}\`。\n\n` +
        `共 ${earlierCount + 1} 段 · ${wikiLink(`sources/${source.id}-0.md`)}（首段） · ${wikiLink(`sources/${source.id}-${start}.md`)}（末段）\n` });
    return pages;
  }
  function progress(store, source, scope, signal) {
    let offset = 0;
    while (offset < source.bytes) {
      signal?.throwIfAborted();
      const draft = committed(store, source, offset, scope);
      if (!draft) break;
      offset = draft.coverage.end;
    }
    return offset;
  }
  const get = id => {
    const scope = getScope();
    return access(scope, false, store => current(store, id, scope));
  };
  function topics(placement, signal) {
    signal?.throwIfAborted();
    const scope = getScope();
    return access(scope, false, store => {
      if (!store) return [];
      const pages = new Map();
      for (const id of store.ids('ingest')) {
        signal?.throwIfAborted();
        const receipt = store.read('ingest', id);
        if (!Array.isArray(receipt?.created)) throw new Error('主题投影所需的摄取收据无效');
        const files = [...new Set([...receipt.created, ...(Array.isArray(receipt.updated) ? receipt.updated : [])])];
        for (const file of files) {
          if (typeof file === 'string' && /^(?:sources|entities|concepts)\/[\p{L}\p{N}\p{M}-]+\.md$/u.test(file) && existingPage(scope, file)) {
            pages.set(file, { path: file, topic: Object.hasOwn(placement, file) ? placement[file] : null });
          }
        }
      }
      return [...pages.values()].sort((a, b) => a.path.localeCompare(b.path));
    });
  }
  return {
    get,
    pending(signal) {
      const scope = getScope();
      return access(scope, false, store => {
        if (!store) return [];
        return store.ids('source').flatMap(id => {
          signal?.throwIfAborted();
          const { source, offset } = current(store, id, scope, signal);
          return usable(source) && offset < source.bytes
            ? [{ id, title: source.title, bytes: source.bytes, offset, capturedAt: source.capturedAt }] : [];
        }).sort((a, b) => a.capturedAt.localeCompare(b.capturedAt) || a.id.localeCompare(b.id));
      });
    },
    report(sourceId, status) {
      const at = new Date().toISOString();
      return access(getScope(), true, store => store.publish('job-report', digest(randomUUID()), { sourceId, status, at }));
    },
    reports() {
      return access(getScope(), false, store => store ? store.ids('job-report').map(id => store.read('job-report', id))
        .filter(row => row && ['ready', 'failed', 'cancelled', 'timeout'].includes(row.status) && /^[a-f0-9]{64}$/u.test(row.sourceId) && Number.isFinite(Date.parse(row.at)))
        .sort((a, b) => b.at.localeCompare(a.at)) : []);
    },
    topics,
    /** @param {Record<string, string>} placement @param {AbortSignal} [signal] */
    refreshTopics(placement, signal) {
      const scope = getScope();
      const pages = topics(placement, signal);
      const groups = new Map();
      for (const page of pages) {
        const label = page.topic ?? '未归位';
        const group = groups.get(label) ?? [];
        group.push(page.path);
        groups.set(label, group);
      }
      checkScope(scope, signal);
      return access(scope, true, store => store.publishTopicMap(function* () {
        yield '# 摄取主题图\n';
        for (const [label, paths] of groups) {
          signal?.throwIfAborted();
          yield `## ${plain(label)}\n`;
          for (const file of paths) yield `- ${wikiLink(file)}`;
          yield '';
        }
      }()));
    },
    hasDraft(id, offset) {
      return access(getScope(), false, store => !!draftFor(store, readSource(store, id), offset));
    },
    /** @param {string} id @param {number} offset @param {number} maxChars @param {AbortSignal} [signal] */
    async window(id, offset, maxChars, signal) {
      const scope = getScope();
      const source = access(scope, false, store => readSource(store, id));
      const window = await readWindow(source, offset, maxChars, signal);
      checkScope(scope, signal);
      return { text: window.text, coverage: window.coverage };
    },
    /** @param {string} id @param {number} offset
     * @param {(input: any) => Promise<unknown>} synthesize
     * @param {{signal?: AbortSignal, language?: string, maxChars?: number, end?: number, revise?: string}} [options] */
    async stage(id, offset, synthesize, options = {}) {
      const { signal, language = '', maxChars = SYNTHESIS_MAX_CHARS, end, revise } = options;
      signal?.throwIfAborted();
      const scope = getScope();
      const result = await access(scope, true, store => store.withSourceLock(id, () => {
        checkScope(scope, signal);
        return stageLocked(scope, id, offset, synthesize, { signal, language, maxChars, end, revise });
      }));
      if (result.status === 'busy') throw new Error('另一会话正在合成此来源，稍后可查看草稿');
      return result;
    },
    draft(id, offset, signal) {
      signal?.throwIfAborted();
      const scope = getScope();
      return access(scope, false, store => {
        const source = readSource(store, id);
        const draft = draftFor(store, source, offset);
        if (!draft) throw new Error('暂无该资料段的整理草稿');
        return { sourceId: id, draftId: draft.id, revision: draft.payloadHash, coverage: draft.coverage,
          pages: pagesFor(store, source, draft).map(page => {
            const exists = existingPage(scope, page.path);
            if (exists && !page.primary) {
              return updateAlreadyPresent(scope, page)
                ? { path: page.path, body: `（已有页面，本次来源已记录）\n\n${page.updateBody}` }
                : { path: page.path, body: `（已有页面，将追加到 ## ${page.updateHeading}）\n\n${page.updateBody}` };
            }
            return { path: page.path, body: page.body };
          }) };
      });
    },
    /** @param {string} id @param {number} offset
     * @param {(page: any, draft: any, check: () => void) => Promise<{status: string}>} publish
     * @param {AbortSignal} [signal] */
    async apply(id, offset, publish, signal) {
      signal?.throwIfAborted();
      const scope = getScope();
      return access(scope, true, store => store.withSourceLock(id, () => applyLocked(scope, id, offset, publish, signal)));
    },
  };

  async function stageLocked(scope, id, offset, synthesize, { signal, language, maxChars, end, revise }) {
    const { source, offset: nextOffset } = access(scope, false, store => current(store, id, scope, signal));
    const previous = access(scope, false, store => draftFor(store, source, offset));
    if (previous && !revise) return { sourceId: id, draftId: previous.id, revision: previous.payloadHash, coverage: previous.coverage, reused: true };
    if (offset !== nextOffset) throw new Error('请从待办记录的下一个字节偏移继续');
    if (revise) {
      if (!previous || previous.payloadHash !== revise) throw new Error('草稿修订基线不匹配');
      access(scope, false, store => {
        if (committed(store, source, offset) || pagesFor(store, source, previous).some(page =>
          existingPage(scope, page.path) && (page.primary || matchesPage(scope, page)))) {
          throw new Error('草稿已有落盘产物，请完成或恢复原提交');
        }
      });
    }
    let window = await readWindow(source, offset, maxChars, signal);
    // The foreground contract can declare exactly which bytes the session read.
    if (end !== undefined) {
      if (!Number.isSafeInteger(end) || end <= offset || end > window.coverage.end) throw new Error('声明的覆盖范围超过本次资料段');
      const data = Buffer.from(window.text).subarray(0, end - offset);
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
      window = { text, coverage: { ...window.coverage, end, chars: text.length, complete: offset === 0 && end === source.bytes } };
    }
    checkScope(scope, signal);
    const data = validateSynthesis(await synthesize({ id, text: window.text, coverage: window.coverage, language, signal }), window.text);
    checkScope(scope, signal);
    const { coverage } = window;
    makePages(source, coverage, data, language);
    const draft = access(scope, true, store => {
      const key = recordId(id, offset);
      const fields = { sourceId: id, sourceHash: source.sha256, coverage, data, language,
        payloadHash: digest(JSON.stringify([coverage, language, data])) };
      if (revise) store.reviseSynthesis(key, revise, fields);
      else store.publish('synthesis', key, fields);
      return draftFor(store, source, offset);
    });
    return { sourceId: id, draftId: draft.id, revision: draft.payloadHash, coverage: draft.coverage };
  }

  async function applyLocked(scope, id, offset, publish, signal) {
    const { source, draft } = access(scope, false, store => {
      const source = readSource(store, id);
      return { source, draft: draftFor(store, source, offset) };
    });
    if (!draft) throw new Error('暂无可发布的整理草稿');
    if (offset > access(scope, false, store => progress(store, source, scope, signal))) throw new Error('请先恢复更早的资料段');
    const verified = await readWindow(source, offset, SYNTHESIS_MAX_CHARS, signal);
    if (draft.coverage.end > verified.coverage.end) throw new Error('草稿引用范围已无法验证');
    const exact = Buffer.from(verified.text).subarray(0, draft.coverage.end - offset);
    validateSynthesis(draft.data, new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(exact));
    checkScope(scope, signal);
    const pages = access(scope, false, store => pagesFor(store, source, draft));
    const pagesByPath = pages.map(page => page.path);
    for (const page of pages) if (Buffer.byteLength(page.body) > MAX_PAGE_BYTES) throw new Error(`生成页超过写入上限：${page.path}`);
    // Validate every destination before prompting or creating any page.
    const existing = access(scope, false, store => committed(store, source, offset));
    for (const page of pages) {
      if (existingPage(scope, page.path, existing ? undefined : page.canonical) && page.primary && !existing && !matchesPage(scope, page)) {
        return { status: 'conflict', path: page.path, created: [] };
      }
    }
    if (existing && pages.every(page => existingPage(scope, page.path))) {
      const nextOffset = access(scope, false, store => progress(store, source, scope, signal));
      return { status: 'already-applied', pages: pagesByPath, coverage: draft.coverage, nextOffset, complete: nextOffset === source.bytes };
    }
    const check = () => {
      checkScope(scope, signal);
      access(scope, false, store => {
        const live = readSource(store, id);
        if (live.sha256 !== source.sha256 || live.bytes !== source.bytes || draftFor(store, live, offset)?.payloadHash !== draft.payloadHash) throw new Error('来源或草稿在发布期间变化');
        if (verified.stat) {
          const body = openBody(live);
          try { if (!sameFile(body.stat, verified.stat)) throw new Error('来源正文在发布期间变化'); }
          finally { fs.closeSync(body.fd); }
        }
      });
    };
    const created = [];
    const updated = [];
    const ready = [];
    const recheckAssociated = () => {
      check();
      if (ready.some(file => !existingPage(scope, file))) throw new Error('关联页在来源页发布前缺失');
    };
    for (const page of pages) {
      check();
      const exists = existingPage(scope, page.path, existing ? undefined : page.canonical);
      if (exists) {
        if (page.primary) {
          if (!existing && !matchesPage(scope, page)) return { status: 'conflict', path: page.path, created, updated };
        } else if (!updateAlreadyPresent(scope, page)) {
          const updatePage = { ...page, mode: 'section', heading: page.updateHeading, body: page.updateBody };
          const outcome = await publish(updatePage, draft, recheckAssociated);
          if (!['updated', 'created', 'unchanged'].includes(outcome.status)) {
            return { status: outcome.status, path: page.path, created, updated };
          }
          if (outcome.status !== 'unchanged') updated.push(page.path);
        }
      } else {
        const outcome = await publish(page, draft, recheckAssociated);
        if (outcome.status !== 'created') return { status: outcome.status, path: page.path, created, updated };
        created.push(page.path);
      }
      ready.push(page.path);
    }
    check();
    if (!pages.every(page => existingPage(scope, page.path))) throw new Error('发布过程中页面缺失；整理仍可重试');
    const nextOffset = access(scope, true, store => {
      const generated = pages.map(page => page.path);
      const { record } = store.publish('ingest', draft.id, { payloadHash: draft.payloadHash, created: generated, updated });
      if (!record || record.payloadHash !== draft.payloadHash) throw new Error('摄取收据未确认，请重试');
      const next = progress(store, source, scope, signal);
      if (next === source.bytes) store.publish('ingest-complete', source.id, { sourceHash: source.sha256, sourcePage: pagesByPath.at(-1) });
      return next;
    });
    return { status: 'created', pages: pagesByPath, created, updated, coverage: draft.coverage, nextOffset,
      complete: nextOffset === source.bytes };
  }
}
