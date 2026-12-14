import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { HTML_EXTRACTOR, isMalformedJson, writeStructuredJson, XML_EXTRACTOR } from './ingest-structured.mjs';

export const SOURCE_FORMATS = { '.md': 'markdown', '.txt': 'text', '.html': 'html', '.htm': 'html', '.pdf': 'pdf', '.docx': 'docx', '.json': 'json', '.xml': 'xml', '.csv': 'csv' };
const BINARY_SIGNATURES = new Map([
  ['504b0304', 'zip'], ['25504446', 'pdf'], ['377abcaf', '7z'], ['1f8b', 'gzip'],
  ['89504e47', 'png'], ['ffd8ff', 'jpeg'], ['47494638', 'gif'], ['424d', 'bmp'],
  ['49492a00', 'tiff'], ['4d4d002a', 'tiff'], ['52494646', 'riff'], ['4d5a', 'exe'],
  ['cffaedfe', 'macho'], ['cefaedfe', 'macho'], ['feedfacf', 'macho'], ['feedface', 'macho'],
  ['cafebabe', 'class'], ['7f454c46', 'elf'], ['0061736d', 'wasm'], ['53514c69', 'sqlite'], ['494433', 'mp3'],
]);

export function detectBinary(buffer) {
  const header = buffer.toString('hex');
  for (const [signature, format] of BINARY_SIGNATURES) if (header.startsWith(signature)) return format;
  return null;
}


const PANDOC = ['/usr/bin/pandoc', '+RTS', '-N1', '-RTS', '--sandbox'];
const CONVERTERS = {
  pdf: ['/usr/bin/pdftotext', '-enc', 'UTF-8', '-nopgbrk', '-', '-'],
  docx: [...PANDOC, '-f', 'docx', '-t', 'plain', '--wrap=none'],
  html: ['/usr/bin/python3', '-I', '-c', HTML_EXTRACTOR],
  xml: ['/usr/bin/python3', '-I', '-c', XML_EXTRACTOR],
};

export function writer(file) {
  return createWriteStream(file, { flags: 'wx', mode: 0o600 });
}

export async function measureSource(file, signal) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(file, { signal })) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: hash.digest('hex') };
}

export function invalidSourceText(text) {
  return /\p{Cf}|\p{Cs}|\p{Zl}|\p{Zp}|(?![\r\n\t])\p{Cc}/u.test(text);
}

/** Stream valid UTF-8 through to disk, retaining the initial byte order mark for plain text. */
async function writeText(input, destination, normalize, signal) {
  const hash = createHash('sha256');
  let bytes = 0;
  let nonempty = false;
  let first = true;
  await pipeline(input, async function* (chunks) {
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    function decoded(chunk, stream) {
      let text;
      try { text = decoder.decode(chunk, { stream }); }
      catch { throw new Error('来源须为有效 UTF-8'); }
      if (!text) return;
      if (normalize) {
        text = text.replace(/\p{Cf}/gu, '').replace(/[\p{Zl}\p{Zp}\f]/gu, '\n')
          .replace(/[^\S\r\n\t]|(?![\r\n\t])\p{Cc}/gu, ' ');
      } else if (invalidSourceText(first ? text.replace(/^\uFEFF/u, '') : text)) {
        throw new Error('来源包含不支持的控制字符');
      }
      first = false;
      nonempty ||= /\S/u.test(text);
      const buffer = Buffer.from(text);
      bytes += buffer.length;
      hash.update(buffer);
      return buffer;
    }
    for await (const chunk of chunks) {
      const buffer = decoded(chunk, true);
      if (buffer?.length) yield buffer;
    }
    const tail = decoded(undefined, false);
    if (tail?.length) yield tail;
  }, writer(destination), { signal });
  return { bytes, sha256: hash.digest('hex'), nonempty };
}

/** The isolated parser receives the original on stdin and streams its text back on stdout. */
async function convert(original, destination, format, signal, timeoutMs) {
  const operation = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(timeoutMs)]);
  operation.throwIfAborted();
  const child = spawn('/usr/bin/bwrap', [
    '--die-with-parent', '--unshare-all', '--clearenv', '--ro-bind', '/usr', '/usr',
    '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
    '--size', '67108864', '--tmpfs', '/tmp', '--dev', '/dev', '--chdir', '/tmp', '--setenv', 'LANG', 'C.UTF-8',
    '/usr/bin/prlimit', '--as=2147483648', '--', ...CONVERTERS[format],
  ], { env: {}, stdio: ['pipe', 'pipe', 'ignore'] });
  let spawnError;
  child.once('error', error => { spawnError = error; });
  const closed = new Promise(resolve => child.once('close', resolve));
  const stop = () => child.kill('SIGKILL');
  operation.addEventListener('abort', stop, { once: true });
  const stopOnError = promise => promise.catch(error => {
    stop();
    throw error;
  });
  const input = stopOnError(pipeline(createReadStream(original), child.stdin, { signal: operation }));
  const output = stopOnError(writeText(child.stdout, destination, true, operation));
  if (operation.aborted) stop();
  const [inputResult, outputResult, exit] = await Promise.allSettled([input, output, closed])
    .finally(() => operation.removeEventListener('abort', stop));
  operation.throwIfAborted();
  if (spawnError?.code === 'ENOENT' || exit.value === 127) {
    throw new Error('文档解析需要系统安装 Bubblewrap、prlimit 和对应的 Pandoc 或 Poppler 工具');
  }
  if (outputResult.status === 'rejected' && ['ENOSPC', 'EDQUOT', 'EACCES', 'EIO'].includes(outputResult.reason?.code)) throw outputResult.reason;
  if (format === 'xml' && exit.value === 65) throw Object.assign(new Error('XML 结构无效或含 DTD'), { code: 'XML_FALLBACK' });
  if (inputResult.status === 'rejected' || outputResult.status === 'rejected' || exit.value !== 0) {
    throw new Error(`无法在隔离环境中提取 ${format.toUpperCase()}。请检查解析工具、文件格式或正文是否可提取`, {
      cause: outputResult.status === 'rejected' ? outputResult.reason : spawnError,
    });
  }
  return outputResult.value;
}

export async function extractSource(original, destination, format, signal, { converterTimeoutMs = 180_000 } = {}) {
  signal?.throwIfAborted();
  const parser = Object.hasOwn(CONVERTERS, format);
  if (format === 'json') {
    try {
      await writeStructuredJson(original, writer(destination), signal);
      return { ...await measureSource(destination, signal), extractor: 'json-structure', extractionStatus: 'success' };
    } catch (error) {
      signal?.throwIfAborted();
      if (!isMalformedJson(error) && error.code !== 'ERR_ENCODING_INVALID_ENCODED_DATA') throw error;
      await rm(destination, { force: true });
    }
  }
  let extracted;
  let extractor = 'passthrough';
  try {
    if (parser) {
      try { extracted = await convert(original, destination, format, signal, converterTimeoutMs); }
      catch (error) { if (error.code !== 'XML_FALLBACK') throw error; }
      if (extracted?.nonempty) extractor = { pdf: 'pdftotext', xml: 'expat', html: 'html-parser', docx: 'pandoc' }[format];
      if (format === 'xml' && !extracted?.nonempty) {
        await rm(destination, { force: true });
        extracted = undefined;
      }
    }
    extracted ??= await writeText(createReadStream(original), destination, false, signal);
  } catch (error) {
    signal?.throwIfAborted();
    if (error.code && error.name !== 'TimeoutError') throw error;
    throw Object.assign(new Error(`无法提取 ${format.toUpperCase()}：${error.message}`, { cause: error }), { code: 'EXTRACTION_FAILED' });
  }
  const { bytes, sha256, nonempty } = extracted;
  if (!nonempty) throw Object.assign(new Error('来源没有可提取的正文'), { code: 'EMPTY_SOURCE' });
  return { bytes, sha256, extractor, extractionStatus: 'success' };
}
