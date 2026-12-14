/**
 * Vault detection - automatically find .pi-wiki directory from current working directory
 */

import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  CONFIG_FILE_NAME,
  INDEX_FILE_NAME,
  PI_WIKI_DIR,
  type VaultInfo,
} from "./defaults.ts";

/**
 * Cache for vault detection results (performance optimization)
 */
const vaultCache = new Map<string, VaultInfo | null>();

/**
 * Detect vault by searching upward from cwd for .pi-wiki directory
 * 
 * @param cwd - Current working directory (from ctx.cwd)
 * @param useCache - Whether to use cached results (default: true)
 * @returns VaultInfo if found, null otherwise
 * 
 * @example
 * ```typescript
 * const vault = detectVault('/home/user/projects/myproject/subdir');
 * // Returns VaultInfo if /home/user/projects/myproject/.pi-wiki exists
 * // or any parent directory has .pi-wiki
 * ```
 */
export function detectVault(
  cwd: string | undefined,
  useCache = true
): VaultInfo | null {
  if (!cwd) return null;

  // Check cache
  if (useCache && vaultCache.has(cwd)) {
    return vaultCache.get(cwd)!;
  }

  // Search upward for .pi-wiki directory
  let current = cwd;
  const root = process.platform === "win32" ? current.split("\\")[0] + "\\" : "/";

  while (current !== root) {
    const piWikiPath = join(current, PI_WIKI_DIR);

    if (isVault(current)) {
      const result: VaultInfo = {
        root: current,
        dotWiki: piWikiPath,
        configPath: join(piWikiPath, CONFIG_FILE_NAME),
        indexPath: join(piWikiPath, INDEX_FILE_NAME),
      };

      // Cache result
      if (useCache) {
        vaultCache.set(cwd, result);
      }

      return result;
    }

    // Move to parent directory
    const parent = dirname(current);
    if (parent === current) {
      // Reached root (safety check)
      break;
    }
    current = parent;
  }

  // Not found
  const result = null;

  // Cache negative result
  if (useCache) {
    vaultCache.set(cwd, result);
  }

  return result;
}

/**
 * Clear vault detection cache
 * 
 * Call this when vault structure changes (e.g., after creating/deleting .pi-wiki)
 */
export function clearVaultCache(): void {
  vaultCache.clear();
}

/**
 * Check if a directory is a valid vault (has .pi-wiki directory)
 * 
 * @param path - Path to check
 * @returns true if path contains .pi-wiki directory
 */
export function isVault(path: string): boolean {
  return lstatSync(join(path, PI_WIKI_DIR), { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/**
 * Get vault cache statistics (for debugging)
 * 
 * @returns Cache size and entries
 */
export function getVaultCacheStats(): {
  size: number;
  entries: Array<{ cwd: string; found: boolean }>;
} {
  const entries = Array.from(vaultCache.entries()).map(([cwd, vault]) => ({
    cwd,
    found: vault !== null,
  }));

  return {
    size: vaultCache.size,
    entries,
  };
}
