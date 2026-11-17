/**
 * Unit tests for vault-detection
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import { mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  detectVault,
  clearVaultCache,
  isVault,
  getVaultCacheStats,
} from "../../../src/config/vault-detection.ts";

describe("vault-detection", () => {
  let testRoot: string;

  before(() => {
    // Create temporary test directory
    testRoot = join(tmpdir(), `pi-wiki-test-${Date.now()}`);
    mkdirSync(testRoot, { recursive: true });
  });

  after(() => {
    // Clean up
    if (existsSync(testRoot)) {
      rmSync(testRoot, { recursive: true, force: true });
    }
  });

  describe("detectVault", () => {
    it("should return null when cwd is undefined", () => {
      const result = detectVault(undefined);
      assert.strictEqual(result, null);
    });

    it("should return null when no .pi-wiki found", () => {
      const noVaultDir = join(testRoot, "no-vault");
      mkdirSync(noVaultDir, { recursive: true });

      const result = detectVault(noVaultDir, false); // disable cache
      assert.strictEqual(result, null);
    });

    it("should find .pi-wiki in current directory", () => {
      const vaultDir = join(testRoot, "vault1");
      const piWikiDir = join(vaultDir, ".pi-wiki");
      mkdirSync(piWikiDir, { recursive: true });

      const result = detectVault(vaultDir, false);
      assert.notStrictEqual(result, null);
      assert.strictEqual(result!.root, vaultDir);
      assert.strictEqual(result!.dotWiki, piWikiDir);
      assert.strictEqual(result!.configPath, join(piWikiDir, "config.json"));
      assert.strictEqual(result!.indexPath, join(piWikiDir, "index.json"));
    });

    it("should find .pi-wiki in parent directory", () => {
      const vaultDir = join(testRoot, "vault2");
      const piWikiDir = join(vaultDir, ".pi-wiki");
      const subDir = join(vaultDir, "sub", "deep");
      mkdirSync(piWikiDir, { recursive: true });
      mkdirSync(subDir, { recursive: true });

      const result = detectVault(subDir, false);
      assert.notStrictEqual(result, null);
      assert.strictEqual(result!.root, vaultDir);
      assert.strictEqual(result!.dotWiki, piWikiDir);
    });

    it("should cache results", () => {
      clearVaultCache();

      const vaultDir = join(testRoot, "vault3");
      const piWikiDir = join(vaultDir, ".pi-wiki");
      mkdirSync(piWikiDir, { recursive: true });

      // First call - should detect and cache
      const result1 = detectVault(vaultDir, true);
      assert.notStrictEqual(result1, null);

      // Check cache
      const stats = getVaultCacheStats();
      assert.strictEqual(stats.size, 1);
      assert.strictEqual(stats.entries[0].cwd, vaultDir);
      assert.strictEqual(stats.entries[0].found, true);

      // Second call - should use cache (same result)
      const result2 = detectVault(vaultDir, true);
      assert.deepStrictEqual(result2, result1);
    });

    it("should cache negative results", () => {
      clearVaultCache();

      const noVaultDir = join(testRoot, "no-vault-cache");
      mkdirSync(noVaultDir, { recursive: true });

      // First call
      const result1 = detectVault(noVaultDir, true);
      assert.strictEqual(result1, null);

      // Check cache
      const stats = getVaultCacheStats();
      assert.strictEqual(stats.size, 1);
      assert.strictEqual(stats.entries[0].cwd, noVaultDir);
      assert.strictEqual(stats.entries[0].found, false);

      // Second call - should use cache
      const result2 = detectVault(noVaultDir, true);
      assert.strictEqual(result2, null);
    });

    it("should bypass cache when useCache=false", () => {
      clearVaultCache();

      const vaultDir = join(testRoot, "vault-no-cache");
      const piWikiDir = join(vaultDir, ".pi-wiki");
      mkdirSync(piWikiDir, { recursive: true });

      // Call with useCache=false
      const result = detectVault(vaultDir, false);
      assert.notStrictEqual(result, null);

      // Cache should still be empty
      const stats = getVaultCacheStats();
      assert.strictEqual(stats.size, 0);
    });
  });

  describe("clearVaultCache", () => {
    it("should clear all cached results", () => {
      clearVaultCache();

      const vaultDir = join(testRoot, "vault-clear");
      const piWikiDir = join(vaultDir, ".pi-wiki");
      mkdirSync(piWikiDir, { recursive: true });

      // Add to cache
      detectVault(vaultDir, true);
      assert.strictEqual(getVaultCacheStats().size, 1);

      // Clear
      clearVaultCache();
      assert.strictEqual(getVaultCacheStats().size, 0);
    });
  });

  describe("isVault", () => {
    it("should return true for directory with .pi-wiki", () => {
      const vaultDir = join(testRoot, "vault-check-true");
      const piWikiDir = join(vaultDir, ".pi-wiki");
      mkdirSync(piWikiDir, { recursive: true });

      const result = isVault(vaultDir);
      assert.strictEqual(result, true);
    });

    it("should return false for directory without .pi-wiki", () => {
      const noVaultDir = join(testRoot, "vault-check-false");
      mkdirSync(noVaultDir, { recursive: true });

      const result = isVault(noVaultDir);
      assert.strictEqual(result, false);
    });
  });

  describe("getVaultCacheStats", () => {
    it("should return cache statistics", () => {
      clearVaultCache();

      const vault1 = join(testRoot, "vault-stats-1");
      const vault2 = join(testRoot, "vault-stats-2");
      mkdirSync(join(vault1, ".pi-wiki"), { recursive: true });
      mkdirSync(vault2, { recursive: true }); // no .pi-wiki

      detectVault(vault1, true);
      detectVault(vault2, true);

      const stats = getVaultCacheStats();
      assert.strictEqual(stats.size, 2);
      assert.strictEqual(stats.entries.length, 2);

      // Find entries (order not guaranteed)
      const entry1 = stats.entries.find((e) => e.cwd === vault1);
      const entry2 = stats.entries.find((e) => e.cwd === vault2);

      assert.notStrictEqual(entry1, undefined);
      assert.strictEqual(entry1!.found, true);

      assert.notStrictEqual(entry2, undefined);
      assert.strictEqual(entry2!.found, false);
    });
  });
});
