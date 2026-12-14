/**
 * Configuration loader - load, merge, and save vault configuration
 */

import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { normalizeVaultPath, readVaultFile } from "../vault-files.mjs";
import { DEFAULT_CONFIG, type VaultInfo, type WikiConfig } from "./defaults.ts";

/**
 * Deep merge two objects, with overrides taking precedence
 * 
 * @param defaults - Default values
 * @param overrides - User-provided values (partial)
 * @returns Merged object
 */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeKnown(defaults: Record<string, unknown>, overrides: unknown): Record<string, unknown> {
  if (!isObject(overrides)) throw new Error("Wiki 配置需要 JSON 对象");
  return Object.fromEntries(Object.entries(defaults).map(([key, value]) => {
    if (!Object.hasOwn(overrides, key)) return [key, structuredClone(value)];
    return [key, isObject(value) ? mergeKnown(value, overrides[key]) : overrides[key]];
  }));
}

/**
 * Load configuration from vault
 * 
 * If config.json doesn't exist, returns default configuration.
 * Invalid config falls back to defaults for legacy callers. The extension uses strict mode.
 * 
 * @param vault - Vault information
 * @returns Merged configuration (defaults + user overrides)
 * 
 * @example
 * ```typescript
 * const vault = detectVault(ctx.cwd);
 * if (vault) {
 *   const config = loadConfig(vault);
 *   console.log(config.recall.enabled); // true (default or user value)
 * }
 * ```
 */
export function loadConfig(vault: VaultInfo, strict = false): WikiConfig {
  try {
    const file = readVaultFile(realpathSync(vault.root), ".pi-wiki/config.json", 64 * 1024);
    if (file.truncated) throw new Error("Wiki 配置超过 64 KiB");
    return parseWikiConfig(file.content);
  } catch (error) {
    if (strict && (error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("无法加载 .pi-wiki/config.json", { cause: error });
    return structuredClone(DEFAULT_CONFIG);
  }
}

export function parseWikiConfig(content: string): WikiConfig {
  const raw: unknown = JSON.parse(content);
  const merged = mergeKnown({ ...DEFAULT_CONFIG }, raw) as unknown as WikiConfig;
  if (isObject(raw) && isObject(raw.ingestion) && Object.hasOwn(raw.ingestion, "customTypes")) {
    const types = raw.ingestion.customTypes;
    if (!isObject(types) || Object.entries(types).some(([name, folder]) =>
      !/^[a-z][a-z0-9_-]{0,63}$/u.test(name) || typeof folder !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N}\p{M}_-]{0,63}$/u.test(folder))) {
      throw new Error("ingestion.customTypes 需要安全的类型名和单层目录名");
    }
    merged.ingestion.customTypes = Object.fromEntries(Object.entries(types)) as Record<string, string>;
  }
  if (isObject(raw) && isObject(raw.ingestion) && Object.hasOwn(raw.ingestion, "topicPlacement")) {
    const placement = raw.ingestion.topicPlacement;
    if (!isObject(placement) || Object.entries(placement).some(([page, topic]) =>
      !/^(?:sources|entities|concepts)\/[\p{L}\p{N}\p{M}-]+\.md$/u.test(page) || typeof topic !== "string" ||
      !topic.trim() || /[\p{C}\p{Zl}\p{Zp}]/u.test(topic))) throw new Error("ingestion.topicPlacement 无效");
    merged.ingestion.topicPlacement = Object.fromEntries(Object.entries(placement)) as Record<string, string>;
  }
  const errors = validateConfig(merged);
  if (errors.length) throw new Error(errors.join(". "));
  merged.index.excludePaths = merged.index.excludePaths.map(entry => normalizeVaultPath(entry.replace(/\/+$/, "")));
  return merged;
}

/**
 * Save configuration to vault
 * 
 * Creates .pi-wiki directory if it doesn't exist.
 * Writes config with pretty formatting (2-space indent).
 * 
 * @param vault - Vault information
 * @param config - Configuration to save
 * @throws Error if write fails
 */
export function saveConfig(vault: VaultInfo, config: WikiConfig): void {
  // Ensure .pi-wiki directory exists
  if (!existsSync(vault.dotWiki)) {
    mkdirSync(vault.dotWiki, { recursive: true });
  }

  // Write config with pretty formatting
  const content = JSON.stringify(config, null, 2);
  writeFileSync(vault.configPath, content, "utf-8");
}

/**
 * Ensure config file exists, creating it with defaults if missing
 * 
 * Idempotent - safe to call multiple times.
 * 
 * @param vault - Vault information
 * @returns true if config was created, false if it already existed
 */
export function ensureConfig(vault: VaultInfo): boolean {
  if (existsSync(vault.configPath)) {
    return false; // Already exists
  }

  // Create with defaults
  saveConfig(vault, DEFAULT_CONFIG);
  return true; // Created
}

/**
 * Validate configuration (basic checks)
 * 
 * @param config - Configuration to validate
 * @returns Validation errors (empty array if valid)
 */
export function validateConfig(config: WikiConfig): string[] {
  const errors: string[] = [];

  if (typeof config.personalVault !== "boolean") errors.push("personalVault must be boolean");

  // Check version
  if (!config.version) {
    errors.push("Missing version");
  }

  // Check recall config
  if (config.recall) {
    if (typeof config.recall.enabled !== "boolean") {
      errors.push("recall.enabled must be boolean");
    }
    if (
      !Number.isInteger(config.recall.maxResults) ||
      config.recall.maxResults < 1 || config.recall.maxResults > 50
    ) {
      errors.push("recall.maxResults must be positive number");
    }
    if (!Number.isFinite(config.recall.minScore) || config.recall.minScore < 0) {
      errors.push("recall.minScore must be number");
    }
    if (
      !Number.isInteger(config.recall.linksFirstThreshold) ||
      config.recall.linksFirstThreshold < 0
    ) {
      errors.push("recall.linksFirstThreshold must be non-negative number");
    }
  }

  // Check index config
  if (config.index) {
    if (typeof config.index.autoRebuild !== "boolean") {
      errors.push("index.autoRebuild must be boolean");
    }
    if (!Array.isArray(config.index.excludePaths) || config.index.excludePaths.some(entry => typeof entry !== "string")) {
      errors.push("index.excludePaths must be array");
    }
  }

  if (config.ingestion) {
    if (config.ingestion.taskModel !== null && (!config.ingestion.taskModel || typeof config.ingestion.taskModel.provider !== "string" || !config.ingestion.taskModel.provider || typeof config.ingestion.taskModel.id !== "string" || !config.ingestion.taskModel.id)) errors.push("ingestion.taskModel must be null or a provider/id pair");
    if (config.ingestion.synthesisLanguage !== null) {
      try {
        if (typeof config.ingestion.synthesisLanguage !== "string" || !Intl.getCanonicalLocales(config.ingestion.synthesisLanguage).length) throw new Error();
      } catch { errors.push("ingestion.synthesisLanguage must be null or a BCP 47 tag"); }
    }
    if (!Number.isSafeInteger(config.ingestion.maxChars) || config.ingestion.maxChars < 2 || config.ingestion.maxChars > 24_000) errors.push("ingestion.maxChars must be between 2 and 24000");
    if (!Number.isSafeInteger(config.ingestion.synthesisMaxTokens) || config.ingestion.synthesisMaxTokens < 1) errors.push("ingestion.synthesisMaxTokens must be a positive integer");
    if (!["off", "warn", "strict", "normalize"].includes(config.ingestion.wikilinkValidation)) errors.push("ingestion.wikilinkValidation is invalid");
    if (!Number.isSafeInteger(config.ingestion.synthesisTimeoutMs) || config.ingestion.synthesisTimeoutMs < 1 || config.ingestion.synthesisTimeoutMs > 600_000) errors.push("ingestion.synthesisTimeoutMs must be between 1 and 600000");
  }

  // Check semantic config
  if (config.semantic) {
    if (typeof config.semantic.enabled !== "boolean") {
      errors.push("semantic.enabled must be boolean");
    }
    if (
      !Number.isFinite(config.semantic.weight) ||
      config.semantic.weight < 0 ||
      config.semantic.weight > 1
    ) {
      errors.push("semantic.weight must be number between 0 and 1");
    }
    if (
      !Number.isFinite(config.semantic.minCosine) ||
      config.semantic.minCosine < 0 ||
      config.semantic.minCosine > 1
    ) {
      errors.push("semantic.minCosine must be number between 0 and 1");
    }
  }

  return errors;
}
