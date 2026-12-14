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
  /** OpenAI-compatible model in the form openai:<model>, or null. */
  embedder: string | null;
}

/**
 * Complete vault configuration
 */
export interface IngestionConfig {
  /** Background synthesis model selected in the trusted project config. Null uses the current session model. */
  taskModel: { provider: string; id: string } | null;
  /** Optional BCP-47 synthesis language. */
  synthesisLanguage: string | null;
  /** Upstream-compatible, visible model-input cap in UTF-16 code units. */
  maxChars: number;
  synthesisMaxTokens: number;
  synthesisTimeoutMs: number;
  topicPlacement: Record<string, string>;
  wikilinkValidation: "off" | "warn" | "strict" | "normalize";
  customTypes: Record<string, string>;
}

/**
 * Complete vault configuration
 */
export interface WikiConfig {
  /** Select the operator-allowlisted personal Vault for this project; grants no path authority. */
  personalVault: boolean;
  /** Configuration version */
  version: string;
  /** Recall configuration */
  recall: RecallConfig;
  /** Index configuration */
  index: IndexConfig;
  /** Semantic search configuration */
  semantic: SemanticConfig;
  /** Explicit source-ingestion synthesis settings. */
  ingestion: IngestionConfig;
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
export const DEFAULT_INGESTION_CONFIG: IngestionConfig = {
  taskModel: null,
  synthesisLanguage: null,
  maxChars: 24_000,
  synthesisMaxTokens: 16_384,
  synthesisTimeoutMs: 120_000,
  topicPlacement: {},
  wikilinkValidation: "warn",
  customTypes: {},
};

/**
 * Default complete configuration
 */
export const DEFAULT_CONFIG: WikiConfig = {
  personalVault: false,
  version: "1.0",
  recall: DEFAULT_RECALL_CONFIG,
  index: DEFAULT_INDEX_CONFIG,
  semantic: DEFAULT_SEMANTIC_CONFIG,
  ingestion: DEFAULT_INGESTION_CONFIG,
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
