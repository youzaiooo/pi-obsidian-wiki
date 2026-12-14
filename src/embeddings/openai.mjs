import { createHash } from 'node:crypto';

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
export const MAX_EMBEDDING_DIMENSIONS = 4096;
export const QUERY_TIMEOUT_MS = 800;
export const BATCH_TIMEOUT_MS = 15000;

export function embeddingDigest(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function unitVector(value, dimensions = undefined) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_EMBEDDING_DIMENSIONS ||
      (dimensions !== undefined && value.length !== dimensions)) throw new Error('无效的 Wiki 向量维度');
  let scale = 0;
  for (const x of value) {
    if (!Number.isFinite(x)) throw new Error('Wiki 向量包含无效数值');
    scale = Math.max(scale, Math.abs(x));
  }
  if (scale === 0) throw new Error('Wiki 向量不能全为零');
  const scaled = value.map(x => x / scale);
  const norm = Math.sqrt(scaled.reduce((sum, x) => sum + x * x, 0));
  return scaled.map(x => x / norm);
}

async function readResponse(response, signal) {
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Wiki 向量接口未返回成功响应');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_RESPONSE_BYTES) throw new Error('Wiki 向量响应过大');
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Vault config can opt in and choose a model, but only the operator authorizes a destination for this Vault. */
export function getEmbeddingDestination(vaultPath, semantic, env = process.env) {
  if (!semantic.enabled || typeof semantic.embedder !== 'string' || !/^openai:[^\s\p{C}]{1,200}$/u.test(semantic.embedder) ||
      env.PI_WIKI_EMBEDDINGS_VAULT !== vaultPath || !env.PI_WIKI_EMBEDDINGS_BASE_URL) return undefined;
  let url;
  try {
    url = new URL(env.PI_WIKI_EMBEDDINGS_BASE_URL);
  } catch {
    return undefined;
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) return undefined;
  url.pathname = url.pathname.replace(/\/+$/, '') + '/embeddings';
  const endpoint = url.href;
  const model = semantic.embedder.slice('openai:'.length);
  return { endpoint, model, id: embeddingDigest(JSON.stringify(['openai', endpoint, model])) };
}

export function getEmbeddingProvider(vaultPath, semantic, env = process.env) {
  const destination = getEmbeddingDestination(vaultPath, semantic, env);
  if (!destination) return undefined;
  const { endpoint, model, id } = destination;
  const apiKey = env.PI_WIKI_EMBEDDINGS_API_KEY?.trim();
  return {
    id,
    /** @param {string[]} inputs @param {number} timeoutMs @param {AbortSignal | undefined} [signal] @param {number | undefined} [dimensions] */
    async embed(inputs, timeoutMs, signal, dimensions) {
      signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(timeoutMs);
      const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      try {
        const response = await fetch(endpoint, {
          method: 'POST', redirect: 'error', signal: requestSignal,
          headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify({ model, input: inputs, encoding_format: 'float' }),
        });
        const payload = await readResponse(response, requestSignal);
        requestSignal.throwIfAborted();
        if (!Array.isArray(payload?.data) || payload.data.length !== inputs.length) throw new Error();
        const vectors = new Array(inputs.length);
        for (const item of payload.data) {
          const index = item?.index;
          if (!Number.isInteger(index) || index < 0 || index >= inputs.length || vectors[index]) throw new Error();
          const vector = unitVector(item.embedding, dimensions);
          dimensions ??= vector.length;
          vectors[index] = vector;
        }
        return vectors;
      } catch {
        signal?.throwIfAborted();
        // Do not expose response bodies, fetch errors, endpoint URLs or credentials to Pi.
        throw new Error(timeout.aborted ? 'Wiki 向量请求超时' : 'Wiki 向量请求失败或响应无效');
      }
    },
  };
}
