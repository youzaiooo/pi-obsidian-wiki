import { Resolver } from 'node:dns/promises';
import https from 'node:https';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { createWriteStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

// The HTTPS connection uses a validated public IPv4 address.
const NON_PUBLIC_V4 = [
  [0, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8], [0xa9fe0000, 16],
  [0xac100000, 12], [0xc0000000, 24], [0xc0000200, 24], [0xc0586300, 24],
  [0xc0a80000, 16], [0xc6120000, 15], [0xc6336400, 24], [0xcb007100, 24], [0xe0000000, 3],
];

export function isPublicIPv4(address) {
  if (isIP(address) !== 4 || address === '168.63.129.16') return false;
  const number = address.split('.').reduce((result, octet) => result * 256 + Number(octet), 0);
  return NON_PUBLIC_V4.every(([base, bits]) => number >>> (32 - bits) !== base >>> (32 - bits));
}

export function captureUrl(value) {
  if (typeof value !== 'string' || value.length > 1024 || /[\p{Cc}\p{Cf}\s\\]/u.test(value) || !value.startsWith('https://')) {
    throw new Error('请输入完整的公网 HTTPS 来源 URL');
  }
  let url;
  try { url = new URL(value); } catch { throw new Error('无效的 HTTPS 来源 URL'); }
  const host = url.hostname;
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.href.length > 1024 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*$/u.test(host) ||
      /\.(?:localhost|local|internal|home|lan|test|invalid|onion|arpa)$/u.test(host)) {
    throw new Error('URL 仅允许公开 DNS 名称的 HTTPS，禁止凭据、非默认端口和片段');
  }
  return url;
}

async function resolveIPv4(host, signal) {
  const resolver = new Resolver();
  const cancel = () => resolver.cancel();
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    // An absolute DNS name avoids search-domain expansion.
    return await resolver.resolve4(host + '.');
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

const MEDIA_FORMATS = new Map([
  ['text/plain', 'text'], ['text/markdown', 'markdown'], ['text/html', 'html'],
  ['application/xhtml+xml', 'html'], ['application/pdf', 'pdf'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  ['application/json', 'json'], ['application/xml', 'xml'], ['text/xml', 'xml'], ['text/csv', 'csv'],
]);
const DECODERS = new Map([['gzip', createGunzip], ['br', createBrotliDecompress], ['deflate', createInflate]]);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;
const DECOMPRESSION_SLACK = 32 * 1024 * 1024;
const MAX_EXPANSION_RATIO = 256;
const counter = update => new Transform({ transform(chunk, _encoding, callback) {
  try { update(chunk.length); callback(null, chunk); } catch (error) { callback(error); }
} });

async function receive(source, destination, signal, url) {
  if (source.statusCode !== 200) throw new Error(`下载失败：HTTP ${source.statusCode}`);
  const [type, ...parameters] = (source.headers['content-type'] ?? '').toLowerCase().split(';').map(value => value.trim());
  const format = MEDIA_FORMATS.get(type);
  const pdfPath = url.pathname.toLowerCase().endsWith('.pdf');
  const canSniffPdf = format === 'text' || type === 'application/octet-stream' || (!type && pdfPath);
  if (!format && !canSniffPdf) throw new Error('响应类型不在支持的网页和文档格式内');
  const declaredCharsets = parameters.filter(value => /^charset\s*=/u.test(value));
  if (format && !['pdf', 'docx'].includes(format) && declaredCharsets.length) {
    const charset = /^charset\s*=\s*(?:"([^"]+)"|([^\s"]+))$/u.exec(declaredCharsets[0]);
    if (declaredCharsets.length !== 1 || !['utf-8', 'utf8', 'us-ascii'].includes(charset?.[1] ?? charset?.[2])) throw new Error('网页字符编码不受支持');
  }
  const encoding = source.headers['content-encoding']?.trim().toLowerCase() ?? 'identity';
  const decoder = DECODERS.get(encoding);
  if (encoding !== 'identity' && !decoder) throw new Error('响应压缩格式不受支持');
  const length = source.headers['content-length'];
  if (length !== undefined && (!/^\d+$/u.test(length) || !Number.isSafeInteger(Number(length)))) throw new Error('无效的响应长度声明');
  const output = createWriteStream(destination, { flags: 'wx', mode: 0o600 });
  let received = 0;
  let expanded = 0;
  const wire = counter(size => {
    received += size;
    if (length !== undefined && received > Number(length)) throw new Error('响应超出声明长度');
  });
  const budget = counter(size => {
    expanded += size;
    if (expanded > DECOMPRESSION_SLACK + received * MAX_EXPANSION_RATIO) throw new Error('压缩响应膨胀率超过安全预算');
  });
  const streams = decoder ? [source, wire, decoder(), budget, output] : [source, wire, output];
  await pipeline(streams, { signal });
  if (!source.complete || (length !== undefined && received !== Number(length))) throw new Error('来源请求未完整完成');
  if (!canSniffPdf) return format;
  const fd = await open(destination, 'r');
  try {
    const header = Buffer.alloc(5);
    await fd.read(header);
    if (header.toString('ascii') === '%PDF-') return 'pdf';
    if (!format || pdfPath) throw new Error('响应的 PDF 签名无效');
    return format;
  } finally { await fd.close(); }
}

/** Every redirect is validated and approved before resolving or opening another socket. */
export async function fetchSourceDocument(url, destination, signal, { resolve = resolveIPv4, request = https.request, confirmRedirect, timeoutMs = 30000 } = {}) {
  const visited = new Set();
  for (let hop = 0; ; hop++) {
    signal?.throwIfAborted();
    url = captureUrl(url.href);
    if (visited.has(url.href) || hop > MAX_REDIRECTS) throw new Error('重定向循环或跳数超限');
    visited.add(url.href);
    const deadline = AbortSignal.timeout(timeoutMs);
    const operation = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const response = await fetchHop(url, destination, operation, resolve, request);
    if (!response.redirect) return response.format;
    if (!confirmRedirect) throw new Error('重定向需要逐跳确认');
    const target = captureUrl(new URL(response.redirect, url).href);
    if (visited.has(target.href) || hop === MAX_REDIRECTS) throw new Error('重定向循环或跳数超限');
    if (await confirmRedirect(target.href) !== true) throw Object.assign(new Error('已取消重定向'), { code: 'CAPTURE_CANCELLED' });
    url = target;
  }
}

async function fetchHop(url, destination, operation, resolve, request) {
  operation.throwIfAborted();
  const answers = await resolve(url.hostname, operation).catch(() => {
    operation.throwIfAborted();
    throw new Error('无法解析来源 URL');
  });
  operation.throwIfAborted();
  const local = new Set(Object.values(networkInterfaces()).flat().map(item => item?.address));
  if (!answers.length || !answers.every(address => isPublicIPv4(address) && !local.has(address))) {
    throw new Error('来源 URL 未解析到允许的公网地址');
  }
  const address = answers[0];
  const agent = new https.Agent({ keepAlive: false });
  try {
    return await new Promise((resolveBody, reject) => {
      let incoming;
      const req = request(url, {
        method: 'GET', agent, family: 4, autoSelectFamily: false, rejectUnauthorized: true,
        maxHeaderSize: 8192, signal: operation,
        headers: {
          Accept: 'text/html, text/markdown, text/plain, application/pdf, application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/json, application/xml, text/xml, text/csv, application/xhtml+xml',
          'Accept-Encoding': 'gzip, br, deflate',
        },
        lookup(_hostname, options, callback) {
          if (options.all) callback(null, [{ address, family: 4 }]);
          else callback(null, address, 4);
        },
      }, response => {
        incoming = response;
        const socket = response.socket;
        if ((request === https.request && !socket) || (socket && (socket.remoteAddress !== address || socket.authorized !== true))) {
          response.destroy();
          req.destroy();
          reject(new Error('实际连接地址或 TLS 授权校验失败'));
          return;
        }
        if (REDIRECTS.has(response.statusCode)) {
          response.destroy();
          if (typeof response.headers.location !== 'string' || !response.headers.location) reject(new Error('无效的重定向地址'));
          else resolveBody({ redirect: response.headers.location });
          return;
        }
        receive(response, destination, operation, url).then(format => resolveBody({ format }), error => {
          response.destroy();
          req.destroy();
          reject(error);
        });
      });
      req.once('error', error => {
        // Wait for the response pipeline to close its destination before the caller cleans staging.
        if (incoming) incoming.destroy(error);
        else reject(error);
      });
      req.end();
    });
  } finally {
    agent.destroy();
  }
}
