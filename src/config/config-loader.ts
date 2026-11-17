/**
 * Configuration loader - load, merge, and save vault configuration
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DEFAULT_CONFIG, type VaultInfo, type WikiConfig } from "./defaults.ts";

/**
 * Deep merge two objects, with overrides taking precedence
 * 
 * @param defaults - Default values
 * @param overrides - User-provided values (partial)
 * @returns Merged object
 */
function deepMerge<T extends object>(defaults: T, overrides: Partial<T>): T {
  const result = { ...defaults };

  for (const key in overrides) {
    const override = overrides[key];
    if (override !== undefined) {
      const defaultValue = result[key];

      if (
        typeof override === "object" &&
        !Array.isArray(override) &&
        override !== null &&
        typeof defaultValue === "object" &&
        !Array.isArray(defaultValue) &&
        defaultValue !== null
      ) {
        // Recursively merge objects
        result[key] = deepMerge(defaultValue, override as any);
      } else {
        // Override primitive values and arrays
        result[key] = override as any;
      }
    }
  }

  return result;
}

/**
 * Load configuration from vault
 * 
 * If config.json doesn't exist, returns default configuration.
 * If JSON parsing fails, logs warning and returns default configuration.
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
export function loadConfig(vault: VaultInfo): WikiConfig {
  try {
    // Check if config file exists
    if (!existsSync(vault.configPath)) {
      // No config file - use defaults (not an error)
      return DEFAULT_CONFIG;
    }

    // Read and parse config file
    const content = readFileSync(vault.configPath, "utf-8");
    const userConfig = JSON.parse(content) as Partial<WikiConfig>;

    // Merge with defaults
    const merged = deepMerge(DEFAULT_CONFIG, userConfig);

    return merged;
  } catch (error) {
    // Log warning but don't throw - graceful degradation
    console.warn(
      `[pi-obsidian-wiki] Failed to load config from ${vault.configPath}:`,
      error instanceof Error ? error.message : String(error)
    );
    console.warn("[pi-obsidian-wiki] Using default configuration");

    return DEFAULT_CONFIG;
  }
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
      typeof config.recall.maxResults !== "number" ||
      config.recall.maxResults < 1
    ) {
      errors.push("recall.maxResults must be positive number");
    }
    if (typeof config.recall.minScore !== "number") {
      errors.push("recall.minScore must be number");
    }
    if (
      typeof config.recall.linksFirstThreshold !== "number" ||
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
    if (!Array.isArray(config.index.excludePaths)) {
      errors.push("index.excludePaths must be array");
    }
  }

  // Check semantic config
  if (config.semantic) {
    if (typeof config.semantic.enabled !== "boolean") {
      errors.push("semantic.enabled must be boolean");
    }
    if (
      typeof config.semantic.weight !== "number" ||
      config.semantic.weight < 0 ||
      config.semantic.weight > 1
    ) {
      errors.push("semantic.weight must be number between 0 and 1");
    }
    if (
      typeof config.semantic.minCosine !== "number" ||
      config.semantic.minCosine < 0 ||
      config.semantic.minCosine > 1
    ) {
      errors.push("semantic.minCosine must be number between 0 and 1");
    }
  }

  return errors;
}
