/**
 * Config Layer - Vault detection and configuration management
 * 
 * @module config
 */

// Re-export all public APIs

// Types and defaults
export type {
  VaultInfo,
  RecallConfig,
  IndexConfig,
  SemanticConfig,
  WikiConfig,
} from "./defaults.ts";

export {
  DEFAULT_CONFIG,
  DEFAULT_RECALL_CONFIG,
  DEFAULT_INDEX_CONFIG,
  DEFAULT_SEMANTIC_CONFIG,
  CONFIG_FILE_NAME,
  INDEX_FILE_NAME,
  PI_WIKI_DIR,
} from "./defaults.ts";

// Vault detection
export {
  detectVault,
  loadDefaultVault,
  clearVaultCache,
  isVault,
  getVaultCacheStats,
} from "./vault-detection.ts";

// Config loader
export {
  loadConfig,
  saveConfig,
  ensureConfig,
  validateConfig,
} from "./config-loader.ts";
