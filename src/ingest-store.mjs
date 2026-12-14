import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { isUtf8 } from 'node:buffer';
import { readVaultFile } from './vault-files.mjs';

// The capture body and original are separate from these bounded records.
const maxRecordBytes = (kind, version = 1) => kind === 'source' && version === 1 ? 5 * 1024 * 1024
  : kind === 'synthesis' || kind === 'synthesis-archive' || kind === 'ingest' ? 2 * 1024 * 1024 : 128 * 1024;
const FOLDER_FLAGS = fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;
export const digest = value => createHash('sha256').update(value).digest('hex');
export const validId = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const recordName = (kind, id) => {
  if (!validId(id)) throw new Error('无效的摄取记录 ID');
  return kind + '-' + id + '.json';
};
const within = (root, candidate) => root === candidate || candidate.startsWith(root + '/');

/** Descriptor-relative records. The callback may hold the directory descriptors across awaited I/O. */
export function withIngestStore(agentDir, scope, create, use) {
  if (process.platform !== 'linux' || !path.isAbsolute(agentDir) || path.resolve(agentDir) !== agentDir || agentDir === '/' ||
      within(agentDir, scope.vaultRoot) || within(scope.vaultRoot, agentDir)) throw new Error('摄取数据目录与 Vault 必须独立');
  const uid = process.getuid();
  const agentParts = agentDir.slice(1).split('/');
  const parts = [...agentParts, 'extension-data', 'pi-obsidian-wiki', 'ingest', digest(JSON.stringify([scope.cwd, scope.vaultRoot, scope.identity]))];
  const chain = [];
  let parent = fs.openSync('/', FOLDER_FLAGS);
  const root = parent;
  const ref = (fd, name = '') => '/proc/self/fd/' + fd + (name ? '/' + name : '');
  const close = () => {
    for (const { fd } of chain.reverse()) fs.closeSync(fd);
    fs.closeSync(root);
  };
  let pending = false;
  try {
    const rootStat = fs.fstatSync(root);
    if ((rootStat.uid !== 0 && rootStat.uid !== uid) || (rootStat.mode & 0o022) !== 0) throw new Error('文件系统根目录权限不安全');
    for (const [index, name] of parts.entries()) {
      const target = ref(parent, name);
      let fd;
      try { fd = fs.openSync(target, FOLDER_FLAGS); }
      catch (error) {
        if (error.code !== 'ENOENT' || index < agentParts.length) throw error;
        if (!create) return use(undefined);
        try { fs.mkdirSync(target, { mode: 0o700 }); } catch (cause) { if (cause.code !== 'EEXIST') throw cause; }
        fd = fs.openSync(target, FOLDER_FLAGS);
      }
      chain.push({ fd, target, privateOnly: index >= agentParts.length - 1 });
      parent = fd;
      check();
    }
    function check() {
      for (const { fd, target, privateOnly } of chain) {
        const current = fs.lstatSync(target);
        const pinned = fs.fstatSync(fd);
        const permitted = privateOnly
          ? current.uid === uid && (current.mode & 0o7777) === 0o700
          : (current.uid === uid || current.uid === 0) && ((current.mode & 0o022) === 0 || (current.mode & 0o1000) !== 0);
        if (!current.isDirectory() || current.dev !== pinned.dev || current.ino !== pinned.ino || !permitted) {
          throw new Error('摄取目录须为当前 agent 的私有普通目录（0700）');
        }
      }
    }
    const directory = fs.realpathSync(ref(parent));
    if (directory !== path.join('/', ...parts)) throw new Error('摄取目录已移动');
    function readRecord(name, kind, id, version) {
      const file = fs.lstatSync(path.join(directory, name), { throwIfNoEntry: false });
      if (!file) return undefined;
      const limit = maxRecordBytes(kind, version);
      if (!file.isFile() || file.nlink !== 1 || file.uid !== uid || (file.mode & 0o7777) !== 0o600 || file.size > limit) {
        throw new Error('无法安全读取摄取记录');
      }
      const data = readVaultFile(directory, name, limit, file);
      check();
      if (data.truncated || !isUtf8(data.data)) throw new Error('无效的摄取记录');
      const record = JSON.parse(data.content);
      if (record?.version !== version || record.id !== id || record.kind !== kind) throw new Error('无效的摄取记录');
      return record;
    }
    function read(kind, id) {
      check();
      return readRecord(recordName(kind, id), kind, id, 1);
    }
    function packetName(id, retry = false) { return recordName(retry ? 'retry' : 'source', id).slice(0, -5); }
    function readSource(id) {
      check();
      const retryName = packetName(id, true);
      const name = fs.lstatSync(ref(parent, retryName), { throwIfNoEntry: false }) ? retryName : packetName(id);
      const packet = ref(parent, name);
      const stat = fs.lstatSync(packet, { throwIfNoEntry: false });
      if (!stat) return read('source', id);
      if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o7777) !== 0o700) {
        throw new Error('无法安全读取来源包');
      }
      const bodyRoot = path.join(directory, name);
      if (fs.realpathSync(packet) !== bodyRoot) throw new Error('来源包目录已移动');
      const record = readRecord(`${name}/manifest.json`, 'source', id, 2);
      if (!record) throw new Error('来源包缺少 manifest.json');
      return { ...record, directory, bodyPath: `${name}/extracted.md` };
    }
    function ids(kind) {
      check();
      const handle = fs.opendirSync(ref(parent));
      const matches = new Set();
      try {
        for (let entry; (entry = handle.readSync()) !== null;) {
          if (!entry.name.startsWith(kind + '-')) continue;
          const name = entry.name.slice(kind.length + 1);
          const id = name.endsWith('.json') ? name.slice(0, -5) : kind === 'source' ? name : '';
          if (validId(id)) matches.add(id);
        }
      } finally { handle.closeSync(); }
      return [...matches].sort();
    }
    function publish(kind, id, fields) {
      if (!create) throw new Error('当前操作不能写入摄取记录');
      const name = recordName(kind, id);
      const existing = read(kind, id);
      if (existing) return { record: existing, created: false };
      const record = { version: 1, id, kind, ...fields };
      const bytes = Buffer.from(JSON.stringify(record));
      if (bytes.length > maxRecordBytes(kind)) throw new Error('摄取记录过大');
      const draft = ref(parent, '.tmp-' + randomUUID());
      const fd = fs.openSync(draft, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, bytes);
        fs.fsyncSync(fd);
        check();
        try { fs.linkSync(draft, ref(parent, name)); }
        catch (error) {
          if (error.code !== 'EEXIST') throw error;
          return { record: read(kind, id), created: false };
        }
        fs.fsyncSync(parent);
      } finally {
        try { fs.unlinkSync(draft); } finally { fs.closeSync(fd); }
      }
      return { record, created: true };
    }
    function reviseSynthesis(id, priorHash, fields) {
      check();
      if (!create) throw new Error('当前操作不能发布整理草稿');
      const current = read('synthesis', id);
      if (!current || current.payloadHash !== priorHash || read('ingest', id)) throw new Error('整理草稿已提交或已变化');
      const archiveId = digest(JSON.stringify([id, priorHash]));
      const archive = publish('synthesis-archive', archiveId, { draft: current }).record;
      if (archive?.draft?.payloadHash !== priorHash) throw new Error('无法确认旧草稿存档');
      const bytes = Buffer.from(JSON.stringify({ version: 1, id, kind: 'synthesis', ...fields }));
      if (bytes.length > maxRecordBytes('synthesis')) throw new Error('摄取记录过大');
      const temporary = ref(parent, `.revision-${randomUUID()}`);
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, bytes);
        fs.fsyncSync(fd);
        check();
        if (read('synthesis', id)?.payloadHash !== priorHash) throw new Error('整理草稿在发布前已变化');
        fs.renameSync(temporary, ref(parent, recordName('synthesis', id)));
        fs.fsyncSync(parent);
      } finally {
        try { fs.rmSync(temporary, { force: true }); } finally { fs.closeSync(fd); }
      }
    }
    async function stageSource(work) {
      if (!create) throw new Error('当前操作不能写入摄取记录');
      check();
      const staging = fs.mkdtempSync(ref(parent, '.source-'));
      try {
        return await work(staging, (id, fields, retry = false) => {
          check();
          const packet = ref(parent, packetName(id, retry));
          const existing = readSource(id);
          if (existing && (!retry || existing.extractionStatus !== 'failed' || fields.extractionStatus !== 'success')) return { record: existing, created: false };
          if (retry && !existing) throw new Error('缺少有待重试的来源');
          for (const file of ['original', 'extracted.md']) {
            const fd = fs.openSync(path.join(staging, file), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
            try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
          }
          const manifest = { version: 2, kind: 'source', id, ...fields };
          const fd = fs.openSync(path.join(staging, 'manifest.json'), 'wx', 0o600);
          try {
            fs.writeFileSync(fd, JSON.stringify(manifest));
            fs.fsyncSync(fd);
          } finally { fs.closeSync(fd); }
          check();
          try { fs.renameSync(staging, packet); }
          catch (error) {
            if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
            const record = readSource(id);
            if (!record) throw error;
            return { record, created: false };
          }
          fs.fsyncSync(parent);
          return { record: readSource(id), created: true };
        });
      } finally { fs.rmSync(staging, { recursive: true, force: true }); }
    }
    function publishTopicMap(lines) {
      if (!create) throw new Error('当前操作不能生成主题图投影');
      check();
      const final = ref(parent, 'topic-map.md');
      const existing = fs.lstatSync(final, { throwIfNoEntry: false });
      if (existing && (!existing.isFile() || existing.uid !== uid || existing.nlink !== 1 || (existing.mode & 0o7777) !== 0o600)) throw new Error('主题图投影文件不安全');
      const staging = ref(parent, `.topic-map-${randomUUID()}`);
      const fd = fs.openSync(staging, 'wx', 0o600);
      try {
        for (const line of lines) fs.writeFileSync(fd, line + '\n');
        fs.fsyncSync(fd);
        check();
        fs.renameSync(staging, final);
        fs.fsyncSync(parent);
      } finally {
        try { fs.rmSync(staging, { force: true }); } finally { fs.closeSync(fd); }
      }
    }
    async function withSourceLock(id, work) {
      check();
      if (!create || !validId(id)) throw new Error('无效的摄取锁');
      const lock = ref(parent, `.source-${id}.lock`);
      const fd = fs.openSync(lock, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK, 0o600);
      try {
        const pinned = fs.fstatSync(fd);
        const current = fs.lstatSync(lock);
        if (!pinned.isFile() || pinned.uid !== uid || pinned.nlink !== 1 || (pinned.mode & 0o7777) !== 0o600 ||
            current.ino !== pinned.ino || current.dev !== pinned.dev) throw new Error('摄取锁文件不安全');
        // flock attaches to the shared open file description. Closing our fd releases it even after a crash.
        const result = spawnSync('/usr/bin/flock', ['-x', '-n', '-E', '75', '3'], { env: {}, stdio: ['ignore', 'ignore', 'ignore', fd], timeout: 1000 });
        if (result.status === 75) return { status: 'busy' };
        if (result.status !== 0) throw new Error('无法获取摄取锁，需安装 util-linux flock');
        check();
        return await work();
      } finally { fs.closeSync(fd); }
    }
    const result = use({ read, readSource, ids, publish, reviseSynthesis, stageSource, withSourceLock, publishTopicMap });
    if (result instanceof Promise) {
      pending = true;
      return result.finally(close);
    }
    return result;
  } finally {
    if (!pending) close();
  }
}
