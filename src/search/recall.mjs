import { queryTerms } from './tokenizer.mjs';
import { scoreAllDocuments } from './scorer.mjs';
import { loadOrRefreshIndex } from '../index/builder.mjs';
export { readMarkdownPage as readPage } from '../vault-files.mjs';

function highlightExcerpt(text, queryTokens, maxLength = 200) {
  if (!text) return '';
  const lowerText = text.toLowerCase();
  const positions = queryTokens.map(token => lowerText.indexOf(token)).filter(pos => pos >= 0);
  const start = positions.length ? Math.max(0, Math.min(...positions) - 50) : 0;
  const end = start + maxLength;
  return (start > 0 ? '...' : '') + text.slice(start, end) + (end < text.length ? '...' : '');
}

function fuseScores(lexical, { scores, weight, minCosine }) {
  const candidates = new Map(lexical.map(item => [item.path, item.score]));
  for (const [path, cosine] of scores) {
    if (cosine <= 0 || (!candidates.has(path) && cosine < minCosine)) continue;
    candidates.set(path, (candidates.get(path) ?? 0) + 12 * weight * cosine);
  }
  return [...candidates].map(([path, score]) => ({ path, score }))
    .sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export async function search(vaultPath, query, options = {}) {
  return searchIndex(vaultPath, loadOrRefreshIndex(vaultPath, options), query, options);
}

export function searchIndex(vaultPath, index, query, options = {}, semantic = undefined) {
  const { limit = 10, minScore = 0, weights, signal } = options;
  signal?.throwIfAborted();
  const tokens = queryTerms(query);
  const lexical = tokens.length > 0 ? scoreAllDocuments(tokens, index, weights) : [];
  const scored = (semantic ? fuseScores(lexical, semantic) : lexical).filter(item => item.score >= minScore);
  signal?.throwIfAborted();
  const results = scored.slice(0, limit).map(({ path, score }) => {
    const file = index.files[path];
    return {
      path, score, title: file.title, excerpt: highlightExcerpt(file.excerpt, tokens),
      tags: file.tags, sources: file.sources,
      inboundLinks: index.graph.inbound[path]?.length ?? 0, linksOut: file.linksOut.length,
    };
  });
  return { results, query, totalMatches: scored.length, vault: vaultPath, pageCount: Object.keys(index.files).length };
}
