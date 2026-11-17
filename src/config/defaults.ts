/**
 * Default configuration and type definitions for pi-obsidian-wiki
 */

/**
 * Vault information returned by vault detection
 */
export interface VaultInfo {
  /** Absolute path to vault root */
  root: string;
  /** Path to .pi-wiki directory */
  dotWiki: string;
  /** Path to config.json */
  configPath: string;
  /** Path to index.json */
  indexPath: string;
}

/**
 * Recall configuration
 */
export interface RecallConfig {
  /** Enable auto-recall on before_agent_start */
  enabled: boolean;
  /** Maximum number of results to return */
  maxResults: number;
  /** Minimum score threshold */
  minScore: number;
  /** Vault page count threshold for links-first mode */
  linksFirstThreshold: number;
}

/**
 * Index configuration
 */
export interface IndexConfig {
  /** Auto-rebuild index when invalid */
  autoRebuild: boolean;
  /** Paths to exclude from indexing (relative to vault root) */
  excludePaths: string[];
}

/**
 * Semantic search configuration (Phase 2)
 */
export interface SemanticConfig {
  /** Enable semantic search */
  enabled: boolean;
  /** Semantic weight in hybrid search (0-1) */
  weight: number;
  /** Minimum cosine similarity threshold */
  minCosine: number;
  /** Embedder model name (e.g., "openai:text-embedding-3-small") */
  embedder: string | null;
}

/**
 * Complete vault configuration
 */
export interface WikiConfig {
  /** Configuration version */
  version: string;
  /** Recall configuration */
  recall: RecallConfig;
  /** Index configuration */
  index: IndexConfig;
  /** Semantic search configuration */
  semantic: SemanticConfig;
}

/**
 * Default recall configuration
 */
export const DEFAULT_RECALL_CONFIG: RecallConfig = {
  enabled: true,
  maxResults: 3,
  minScore: 5,
  linksFirstThreshold: 50,
};

/**
 * Default index configuration
 */
export const DEFAULT_INDEX_CONFIG: IndexConfig = {
  autoRebuild: true,
  excludePaths: [],
};

/**
 * Default semantic configuration
 */
export const DEFAULT_SEMANTIC_CONFIG: SemanticConfig = {
  enabled: false,
  weight: 0.5,
  minCosine: 0.2,
  embedder: null,
};

/**
 * Default complete configuration
 */
export const DEFAULT_CONFIG: WikiConfig = {
  version: "1.0",
  recall: DEFAULT_RECALL_CONFIG,
  index: DEFAULT_INDEX_CONFIG,
  semantic: DEFAULT_SEMANTIC_CONFIG,
};

/**
 * Configuration file name
 */
export const CONFIG_FILE_NAME = "config.json";

/**
 * Index file name
 */
export const INDEX_FILE_NAME = "index.json";

/**
 * .pi-wiki directory name
 */
export const PI_WIKI_DIR = ".pi-wiki";
