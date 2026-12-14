import { tokenize } from './tokenizer.mjs';

const DEFAULT_WEIGHTS = { title: 5, tags: 2, excerpt: 1 };

/** Collect only the query terms while computing weighted term frequencies. */
function matchDocument(file, queryFrequency, weights) {
  const matches = new Map();
  const fields = [
    [file.title, weights.title],
    [file.tags?.join(' '), weights.tags],
    [file.excerpt, weights.excerpt],
  ];
  for (const [text, weight] of fields) {
    if (!text) continue;
    for (const token of tokenize(text)) {
      const frequency = queryFrequency.get(token);
      if (frequency) matches.set(token, (matches.get(token) ?? 0) + weight * frequency);
    }
  }
  return matches;
}

export function scoreAllDocuments(queryTokens, index, weights = {}) {
  const fieldWeights = { ...DEFAULT_WEIGHTS, ...weights };
  const queryFrequency = new Map();
  for (const token of queryTokens) queryFrequency.set(token, (queryFrequency.get(token) ?? 0) + 1);
  const documentFrequency = new Map();
  const documents = Object.entries(index.files);
  const candidates = [];

  // Count document frequency and term frequency in a single tokenization pass.
  for (const [path, file] of documents) {
    const matches = matchDocument(file, queryFrequency, fieldWeights);
    if (matches.size === 0) continue;
    candidates.push({ path, matches });
    for (const token of matches.keys()) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
  }
  const inverseFrequency = new Map();
  for (const [token, count] of documentFrequency) {
    // A common term still carries evidence in a small vault.
    inverseFrequency.set(token, 1 + Math.log((documents.length + 1) / (count + 1)));
  }
  const results = [];
  for (const { path, matches } of candidates) {
    let score = 0;
    for (const [token, frequency] of matches) score += frequency * inverseFrequency.get(token);
    if (score > 0) results.push({ path, score });
  }
  return results.sort((a, b) => b.score - a.score);
}
