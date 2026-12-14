import fs from 'node:fs';
import path from 'node:path';
import { isUtf8 } from 'node:buffer';
import { normalizeVaultPath, pageIsExcluded } from './vault-files.mjs';

export const MAX_PAGE_BYTES = 64 * 1024;
const MAX_CONFIG_BYTES = 64 * 1024;
const MAX_GRANT_BYTES = 4096;
const DIRECTORY = fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;
const statOptions = { bigint: true, throwIfNoEntry: false };

class Refusal extends Error {}
function refuse(status) { throw new Refusal(status); }
function same(a, b) { return !!a && !!b && a.dev === b.dev && a.ino === b.ino; }
function unchanged(a, b) {
  return same(a, b) && a.nlink === b.nlink && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}
function privateDirectory(stat) {
  return stat.isDirectory() && stat.uid === BigInt(process.getuid()) && (stat.mode & 0o7777n) === 0o700n;
}
function safeGrantAncestor(stat) {
  // The path above the private agent may traverse shared sticky directories (e.g. /tmp).
  return stat.isDirectory() && (stat.uid === 0n || stat.uid === BigInt(process.getuid())) &&
    ((stat.mode & 0o022n) === 0n || (stat.mode & 0o1000n) !== 0n);
}
function stat(file) { return fs.lstatSync(file, statOptions); }
function fstat(fd) { return fs.fstatSync(fd, { bigint: true }); }
function fdPath(fd, name = '') { return `/proc/self/fd/${fd}${name ? '/' + name : ''}`; }

function checkedPath(value) {
  try { normalizeVaultPath(value); } catch { refuse('invalid-path'); }
  if (value.length > 1024 || !value.endsWith('.md') || /[:\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{White_Space}]/u.test(value) ||
      value.split('/').some(part => part !== part.trim() || Buffer.byteLength(part) > 255) || pageIsExcluded(value)) {
    refuse('invalid-path');
  }
  return value;
}

function pageBytes(content, format) {
  if (typeof content !== 'string' || !content.trim() || /[\p{Cs}\0]/u.test(content) ||
      Buffer.byteLength(content) > MAX_PAGE_BYTES || (format !== 'text' && format !== 'template')) refuse('invalid-content');
  if (format === 'template') {
    const first = content.split(/\r\n?|\n/u).find(line => line.trim());
    const heading = /^ {0,3}#{1,6}[ \t]+(.+)$/u.exec(first ?? '')?.[1].trim();
    if (!heading || /^#+$/u.test(heading)) refuse('invalid-content');
  }
  return Buffer.from(content, 'utf8');
}

function contains(root, dir) {
  const relative = path.relative(root, dir);
  return relative !== '..' && !relative.startsWith('../') && !path.isAbsolute(relative);
}

function readSnapshot(file, limit, failure, allowed = () => true) {
  const before = stat(file);
  if (!before) return undefined;
  if (!before.isFile() || before.nlink !== 1n || before.size > limit || !allowed(before)) refuse(failure);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    if (!unchanged(before, fstat(fd))) refuse(failure);
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const n = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!n) break;
      offset += n;
    }
    const data = bytes.subarray(0, offset);
    if (offset !== Number(before.size) || !isUtf8(data) || !unchanged(before, fstat(fd)) ||
        !unchanged(before, stat(file))) refuse(failure);
    return { id: before, data };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Experimental Linux create-only with an operator grant for the current project pair.
 * @param {{ agentDir: string, getCwd: () => string, isTrusted: () => boolean,
 *   path: string, content: string, format?: 'text' | 'template', signal?: AbortSignal,
 *   confirm?: (path: string, bytes: number) => Promise<boolean>,
 *   parseExcludes: (content: string) => string[], createParents?: boolean,
 *   ingestionScope?: { cwd: string, vaultRoot: string, check: () => void } }} options
 */
export async function ensureProjectPage(options) {
  const { agentDir, getCwd, isTrusted, signal, confirm, parseExcludes } = options;
  let targetPath;
  let outcome = 'failed';
  let published = false;
  let cleanupFailed = false;
  const descriptors = [];
  const hold = (file, flags = DIRECTORY, mode = undefined) => {
    const fd = fs.openSync(file, flags, mode);
    descriptors.push(fd);
    return fd;
  };
  let scratch;
  let staging;
  try {
    targetPath = checkedPath(options.path);
    if (isTrusted() !== true) refuse('untrusted');
    if (!confirm) refuse('confirmation-required');
    signal?.throwIfAborted();
    if (process.platform !== 'linux') refuse('unsupported-platform');
    const data = pageBytes(options.content, options.format ?? 'text');
    const canonicalCwd = () => {
      const cwd = getCwd();
      if (!path.isAbsolute(cwd)) refuse('unsafe-path');
      return fs.realpathSync(cwd);
    };
    const projectRoot = canonicalCwd();
    const filesystemRoot = hold('/');

    /** @type {{ name: string, fd: number, parent: number, id: fs.BigIntStats }[]} */
    const directories = [];
    const openDir = (parent, name) => {
      const fd = hold(fdPath(parent, name));
      const id = fstat(fd);
      if (!same(id, stat(fdPath(parent, name)))) refuse('unsafe-path');
      directories.push({ name, fd, parent, id });
      return fd;
    };
    const hasMarker = (fd, name) => stat(fdPath(fd, name));
    const cwdParts = projectRoot.split('/').filter(Boolean);
    const cwdChain = [];
    let current = filesystemRoot;
    for (const name of cwdParts) {
      const fd = openDir(current, name);
      cwdChain.push(fd);
      current = fd;
    }
    // Pi scopes trust to the session cwd. The nearest project Vault may be above it.
    const vaultAt = cwdChain.findLastIndex(fd => hasMarker(fd, '.pi-wiki'));
    if (vaultAt < 0) refuse('no-vault');
    const root = cwdChain[vaultAt];
    const vaultRoot = '/' + cwdParts.slice(0, vaultAt + 1).join('/');
    if (fs.realpathSync(fdPath(current)) !== projectRoot || fs.realpathSync(fdPath(root)) !== vaultRoot) refuse('unsafe-path');
    const ingestion = options.ingestionScope;
    if (ingestion && (ingestion.cwd !== projectRoot || ingestion.vaultRoot !== vaultRoot)) refuse('scope-changed');
    const metadata = openDir(root, '.pi-wiki');
    /** @type {{ name: string, fd: number, parent: number, id: fs.BigIntStats, privateOnly: boolean }[]} */
    const grantDirectories = [];
    const grantDirectoryIsSafe = (id, privateOnly) => (privateOnly ? privateDirectory : safeGrantAncestor)(id);
    function checkGrantDirectories(failure) {
      for (const { name, fd, parent, id, privateOnly } of grantDirectories) {
        if (!same(id, stat(fdPath(parent, name))) || !grantDirectoryIsSafe(fstat(fd), privateOnly)) refuse(failure);
      }
    }
    function readGrant(file, failure) {
      checkGrantDirectories(failure);
      const snapshot = readSnapshot(file, MAX_GRANT_BYTES, failure,
        id => id.uid === BigInt(process.getuid()) && (id.mode & 0o7777n) === 0o600n);
      checkGrantDirectories(failure);
      if (!snapshot) refuse(failure);
      const grant = JSON.parse(snapshot.data.toString('utf8'));
      if (!grant || typeof grant !== 'object' || Array.isArray(grant) || Object.keys(grant).length !== 2 ||
          !Object.hasOwn(grant, 'projectRoot') || !Object.hasOwn(grant, 'vaultRoot') ||
          grant.projectRoot !== projectRoot || grant.vaultRoot !== vaultRoot) refuse(failure);
      return snapshot;
    }
    let grantFile, authorized;
    try {
      if (!path.isAbsolute(agentDir) || path.resolve(agentDir) !== agentDir || agentDir === '/' ||
          contains(agentDir, vaultRoot) || contains(vaultRoot, agentDir) || !safeGrantAncestor(fstat(filesystemRoot))) {
        refuse('write-not-authorized');
      }
      const agentParts = agentDir.slice(1).split('/');
      let parent = filesystemRoot;
      for (const [i, name] of [...agentParts, 'extension-data', 'pi-obsidian-wiki'].entries()) {
        const fd = hold(fdPath(parent, name));
        const id = fstat(fd);
        const privateOnly = i >= agentParts.length - 1;
        if (!(privateOnly ? privateDirectory(id) : safeGrantAncestor(id))) refuse('write-not-authorized');
        grantDirectories.push({ name, fd, parent, id, privateOnly });
        parent = fd;
      }
      grantFile = fdPath(parent, ingestion ? 'ingest-write-grant.json' : 'write-grant.json');
      authorized = readGrant(grantFile, 'write-not-authorized');
    } catch { refuse('write-not-authorized'); }

    function checkGrant() {
      try {
        const now = readGrant(grantFile, 'grant-changed');
        if (!unchanged(authorized.id, now.id) || !authorized.data.equals(now.data)) refuse('grant-changed');
      } catch { refuse('grant-changed'); }
    }
    const parts = targetPath.split('/');
    const filename = parts.pop();
    const belowRoot = cwdChain.slice(vaultAt + 1);
    let parent = root;
    let opened = 0;
    function openParents(create) {
      while (opened < parts.length) {
        const name = parts[opened];
        const location = fdPath(parent, name);
        if (!stat(location)) {
          if (!options.createParents) refuse('unsafe-path');
          if (!create) break;
          recheck();
          try { fs.mkdirSync(location, { mode: 0o700 }); }
          catch (error) { if (error.code !== 'EEXIST') throw error; }
        }
        parent = openDir(parent, name);
        belowRoot.push(parent);
        opened++;
        if (create) recheck();
      }
    }
    openParents(false);
    const configPath = fdPath(metadata, 'config.json');
    function checkDirectories() {
      if (isTrusted() !== true) refuse('untrusted');
      if (canonicalCwd() !== projectRoot) refuse('scope-changed');
      checkGrantDirectories('grant-changed');
      for (const dir of directories) {
        if (!same(dir.id, stat(fdPath(dir.parent, dir.name)))) refuse('unsafe-path');
      }
      for (const fd of belowRoot) {
        if (hasMarker(fd, '.pi-wiki') || hasMarker(fd, '.obsidian')) refuse('nested-vault');
      }
    }
    const readConfig = () => readSnapshot(configPath, MAX_CONFIG_BYTES, 'unsafe-config');
    function requireAbsent() {
      const target = opened === parts.length ? stat(fdPath(parent, filename)) : undefined;
      if (target) refuse(target.isFile() && target.nlink === 1n ? 'conflict' : 'unsafe-path');
    }
    checkDirectories();
    const config = readConfig();
    if (config) {
      let excludes;
      try { excludes = parseExcludes(config.data.toString('utf8')); } catch { refuse('unsafe-config'); }
      if (pageIsExcluded(targetPath, excludes)) refuse('excluded');
    }
    function recheck() {
      checkDirectories();
      const now = readConfig();
      if ((config || now) && (!config || !now || !unchanged(config.id, now.id) || !config.data.equals(now.data))) {
        refuse('scope-changed');
      }
      checkGrant();
      ingestion?.check();
      signal?.throwIfAborted();
    }
    requireAbsent();
    recheck();
    if (await confirm(targetPath, data.length) !== true) refuse('cancelled');
    recheck();
    openParents(true);
    requireAbsent();
    const finalPath = fdPath(parent, filename);

    const dir = fs.mkdtempSync(fdPath(parent, '.pi-wiki-create-'));
    scratch = { dir, id: stat(dir), fd: undefined };
    scratch.fd = hold(dir);
    if (!same(scratch.id, fstat(scratch.fd)) || !privateDirectory(fstat(scratch.fd))) refuse('unsafe-path');
    const stagedPath = fdPath(scratch.fd, 'page');
    const fd = fs.openSync(stagedPath, 'wx', 0o600);
    try {
      staging = { file: stagedPath, id: fstat(fd) };
      recheck();
      if (!same(staging.id, stat(stagedPath)) || staging.id.nlink !== 1n) refuse('unsafe-path');
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
      recheck();
      const written = fstat(fd);
      if (!same(written, staging.id) || written.size !== BigInt(data.length) || written.nlink !== 1n ||
          !unchanged(written, stat(stagedPath))) refuse('unsafe-path');
      staging.written = written;
    } finally {
      fs.closeSync(fd);
    }
    if (!same(scratch.id, stat(dir)) || !privateDirectory(fstat(scratch.fd)) ||
        !unchanged(staging.written, stat(stagedPath))) refuse('unsafe-path');
    recheck();
    // No portable inode-conditional unlink of the final name exists. Never unlink it.
    // link is atomic/no-replace but a directory can be moved after the last check.
    try { fs.linkSync(stagedPath, finalPath); } catch (error) {
      if (error?.code === 'EEXIST') refuse('conflict');
      throw error;
    }
    published = true;
    const linked = stat(finalPath);
    if (!same(staging.id, linked) || linked.nlink !== 2n || linked.size !== staging.written.size ||
        linked.mtimeNs !== staging.written.mtimeNs) refuse('unsafe-path');
    recheck();
    outcome = 'created';
  } catch (error) {
    if (published) outcome = 'publication-uncertain';
    else if (signal?.aborted) outcome = 'cancelled';
    else if (error instanceof Refusal) outcome = error.message;
    else if (error?.code === 'EACCES' || error?.code === 'EPERM' || error?.code === 'EROFS') outcome = 'permission-denied';
    else if (error?.code === 'ENOTDIR' || error?.code === 'ELOOP' || error?.code === 'ENOENT') outcome = 'unsafe-path';
  } finally {
    if (staging) {
      try {
        if (!same(staging.id, stat(staging.file))) cleanupFailed = true;
        else fs.unlinkSync(staging.file);
      } catch { cleanupFailed = true; }
    }
    if (scratch) {
      try {
        if (!same(scratch.id, stat(scratch.dir))) cleanupFailed = true;
        else fs.rmdirSync(scratch.dir);
      } catch { cleanupFailed = true; }
    }
    for (const fd of descriptors.reverse()) {
      try { fs.closeSync(fd); } catch { cleanupFailed = true; }
    }
  }
  return { status: cleanupFailed ? (published ? 'publication-uncertain' : 'cleanup-incomplete') : outcome,
    ...(targetPath === undefined ? {} : { path: targetPath }) };
}
