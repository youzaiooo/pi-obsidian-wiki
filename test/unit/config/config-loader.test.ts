/**
 * Unit tests for config-loader
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import { mkdirSync, rmSync, existsSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  loadConfig,
  saveConfig,
  ensureConfig,
  validateConfig,
} from "../../../src/config/config-loader.ts";
import { DEFAULT_CONFIG, type VaultInfo, type WikiConfig } from "../../../src/config/defaults.ts";

describe("config-loader", () => {
  let testRoot: string;

  before(() => {
    // Create temporary test directory
    testRoot = join(tmpdir(), `pi-wiki-config-test-${Date.now()}`);
    mkdirSync(testRoot, { recursive: true });
  });

  after(() => {
    // Clean up
    if (existsSync(testRoot)) {
      rmSync(testRoot, { recursive: true, force: true });
    }
  });

  function createVaultInfo(name: string): VaultInfo {
    const root = join(testRoot, name);
    const dotWiki = join(root, ".pi-wiki");
    return {
      root,
      dotWiki,
      configPath: join(dotWiki, "config.json"),
      indexPath: join(dotWiki, "index.json"),
    };
  }

  describe("loadConfig", () => {
    it("should return default config when config file doesn't exist", () => {
      const vault = createVaultInfo("no-config");
      mkdirSync(vault.dotWiki, { recursive: true });

      const config = loadConfig(vault);

      assert.deepStrictEqual(config, DEFAULT_CONFIG);
    });

    it("should load and merge user config with defaults", () => {
      const vault = createVaultInfo("partial-config");
      mkdirSync(vault.dotWiki, { recursive: true });

      // Write partial config (only override some values)
      const userConfig = {
        recall: {
          maxResults: 5,
          enabled: false,
        },
      };
      writeFileSync(vault.configPath, JSON.stringify(userConfig), "utf-8");

      const config = loadConfig(vault);

      // User values should override
      assert.strictEqual(config.recall.maxResults, 5);
      assert.strictEqual(config.recall.enabled, false);

      // Non-overridden values should use defaults
      assert.strictEqual(config.recall.minScore, DEFAULT_CONFIG.recall.minScore);
      assert.strictEqual(
        config.recall.linksFirstThreshold,
        DEFAULT_CONFIG.recall.linksFirstThreshold
      );
      assert.deepStrictEqual(config.index, DEFAULT_CONFIG.index);
      assert.deepStrictEqual(config.semantic, DEFAULT_CONFIG.semantic);
    });

    it("should load complete user config", () => {
      const vault = createVaultInfo("full-config");
      mkdirSync(vault.dotWiki, { recursive: true });

      // Write complete config
      const userConfig: WikiConfig = {
        personalVault: false,
        version: "1.0",
        recall: {
          enabled: false,
          maxResults: 10,
          minScore: 3,
          linksFirstThreshold: 100,
        },
        index: {
          autoRebuild: false,
          excludePaths: ["raw/", ".trash/"],
        },
        semantic: {
          enabled: true,
          weight: 0.7,
          minCosine: 0.3,
          embedder: "openai:text-embedding-3-small",
        },
        ingestion: structuredClone(DEFAULT_CONFIG.ingestion),
      };
      writeFileSync(vault.configPath, JSON.stringify(userConfig), "utf-8");

      const config = loadConfig(vault);

      assert.deepStrictEqual(config, { ...userConfig, index: { ...userConfig.index, excludePaths: ["raw", ".trash"] } });
      assert.deepStrictEqual(config.ingestion, DEFAULT_CONFIG.ingestion);
    });

    it("should return default config when JSON parsing fails", () => {
      const vault = createVaultInfo("invalid-json");
      mkdirSync(vault.dotWiki, { recursive: true });

      // Write invalid JSON
      writeFileSync(vault.configPath, "{invalid json}", "utf-8");

      const config = loadConfig(vault);

      // Should gracefully fall back to defaults
      assert.deepStrictEqual(config, DEFAULT_CONFIG);
    });

    it("should handle nested partial config", () => {
      const vault = createVaultInfo("nested-partial");
      mkdirSync(vault.dotWiki, { recursive: true });

      // Only override one nested value
      const userConfig = {
        semantic: {
          weight: 0.8,
        },
      };
      writeFileSync(vault.configPath, JSON.stringify(userConfig), "utf-8");

      const config = loadConfig(vault);

      // Overridden value
      assert.strictEqual(config.semantic.weight, 0.8);

      // Non-overridden values in semantic should use defaults
      assert.strictEqual(config.semantic.enabled, DEFAULT_CONFIG.semantic.enabled);
      assert.strictEqual(config.semantic.minCosine, DEFAULT_CONFIG.semantic.minCosine);
      assert.strictEqual(config.semantic.embedder, DEFAULT_CONFIG.semantic.embedder);

      // Other top-level sections should use defaults
      assert.deepStrictEqual(config.recall, DEFAULT_CONFIG.recall);
      assert.deepStrictEqual(config.index, DEFAULT_CONFIG.index);
    });
  });

  describe("saveConfig", () => {
    it("should save config to file", () => {
      const vault = createVaultInfo("save-config");
      mkdirSync(vault.dotWiki, { recursive: true });

      const customConfig: WikiConfig = {
        ...DEFAULT_CONFIG,
        recall: {
          ...DEFAULT_CONFIG.recall,
          maxResults: 7,
        },
      };

      saveConfig(vault, customConfig);

      // Verify file was created
      assert.strictEqual(existsSync(vault.configPath), true);

      // Verify content
      const content = readFileSync(vault.configPath, "utf-8");
      const parsed = JSON.parse(content);
      assert.deepStrictEqual(parsed, customConfig);
    });

    it("should create .pi-wiki directory if it doesn't exist", () => {
      const vault = createVaultInfo("save-no-dir");
      mkdirSync(vault.root, { recursive: true });
      // Note: NOT creating vault.dotWiki

      saveConfig(vault, DEFAULT_CONFIG);

      // Verify directory was created
      assert.strictEqual(existsSync(vault.dotWiki), true);
      assert.strictEqual(existsSync(vault.configPath), true);
    });

    it("should format JSON with 2-space indent", () => {
      const vault = createVaultInfo("save-format");
      mkdirSync(vault.dotWiki, { recursive: true });

      saveConfig(vault, DEFAULT_CONFIG);

      const content = readFileSync(vault.configPath, "utf-8");

      // Check for 2-space indentation
      assert.strictEqual(content.includes('  "version"'), true);
      assert.strictEqual(content.includes('    "enabled"'), true);
    });
  });

  describe("ensureConfig", () => {
    it("should create config if it doesn't exist", () => {
      const vault = createVaultInfo("ensure-create");
      mkdirSync(vault.dotWiki, { recursive: true });

      const created = ensureConfig(vault);

      assert.strictEqual(created, true);
      assert.strictEqual(existsSync(vault.configPath), true);

      // Verify it's the default config
      const content = readFileSync(vault.configPath, "utf-8");
      const parsed = JSON.parse(content);
      assert.deepStrictEqual(parsed, DEFAULT_CONFIG);
    });

    it("should not modify existing config", () => {
      const vault = createVaultInfo("ensure-existing");
      mkdirSync(vault.dotWiki, { recursive: true });

      // Write custom config
      const customConfig: WikiConfig = {
        ...DEFAULT_CONFIG,
        recall: {
          ...DEFAULT_CONFIG.recall,
          maxResults: 99,
        },
      };
      saveConfig(vault, customConfig);

      const created = ensureConfig(vault);

      assert.strictEqual(created, false);

      // Verify config unchanged
      const content = readFileSync(vault.configPath, "utf-8");
      const parsed = JSON.parse(content);
      assert.strictEqual(parsed.recall.maxResults, 99);
    });

    it("should be idempotent", () => {
      const vault = createVaultInfo("ensure-idempotent");
      mkdirSync(vault.dotWiki, { recursive: true });

      const created1 = ensureConfig(vault);
      const created2 = ensureConfig(vault);
      const created3 = ensureConfig(vault);

      assert.strictEqual(created1, true); // First call creates
      assert.strictEqual(created2, false); // Subsequent calls don't
      assert.strictEqual(created3, false);
    });
  });

  describe("validateConfig", () => {
    it("should return empty array for valid config", () => {
      const errors = validateConfig(DEFAULT_CONFIG);
      assert.deepStrictEqual(errors, []);
    });

    it("should detect missing version", () => {
      const config = { ...DEFAULT_CONFIG, version: "" as any };
      const errors = validateConfig(config);
      assert.strictEqual(errors.some((e) => e.includes("version")), true);
    });

    it("should detect invalid recall.enabled", () => {
      const config = {
        ...DEFAULT_CONFIG,
        recall: { ...DEFAULT_CONFIG.recall, enabled: "yes" as any },
      };
      const errors = validateConfig(config);
      assert.strictEqual(errors.some((e) => e.includes("recall.enabled")), true);
    });

    it("should detect invalid recall.maxResults", () => {
      const config = {
        ...DEFAULT_CONFIG,
        recall: { ...DEFAULT_CONFIG.recall, maxResults: 0 },
      };
      const errors = validateConfig(config);
      assert.strictEqual(errors.some((e) => e.includes("recall.maxResults")), true);
    });

    it("should detect invalid recall.minScore", () => {
      const config = {
        ...DEFAULT_CONFIG,
        recall: { ...DEFAULT_CONFIG.recall, minScore: "high" as any },
      };
      const errors = validateConfig(config);
      assert.strictEqual(errors.some((e) => e.includes("recall.minScore")), true);
    });

    it("should detect invalid recall.linksFirstThreshold", () => {
      const config = {
        ...DEFAULT_CONFIG,
        recall: { ...DEFAULT_CONFIG.recall, linksFirstThreshold: -1 },
      };
      const errors = validateConfig(config);
      assert.strictEqual(errors.some((e) => e.includes("recall.linksFirstThreshold")), true);
    });

    it("should detect invalid index.autoRebuild", () => {
      const config = {
        ...DEFAULT_CONFIG,
        index: { ...DEFAULT_CONFIG.index, autoRebuild: 1 as any },
      };
      const errors = validateConfig(config);
      assert.strictEqual(errors.some((e) => e.includes("index.autoRebuild")), true);
    });

    it("should detect invalid index.excludePaths", () => {
      const config = {
        ...DEFAULT_CONFIG,
        index: { ...DEFAULT_CONFIG.index, excludePaths: "raw/" as any },
      };
      const errors = validateConfig(config);
      assert.strictEqual(errors.some((e) => e.includes("index.excludePaths")), true);
    });

    it("should detect invalid semantic.weight", () => {
      const config = {
        ...DEFAULT_CONFIG,
        semantic: { ...DEFAULT_CONFIG.semantic, weight: 1.5 },
      };
      const errors = validateConfig(config);
      assert.strictEqual(errors.some((e) => e.includes("semantic.weight")), true);
    });

    it("should detect invalid semantic.minCosine", () => {
      const config = {
        ...DEFAULT_CONFIG,
        semantic: { ...DEFAULT_CONFIG.semantic, minCosine: -0.1 },
      };
      const errors = validateConfig(config);
      assert.strictEqual(errors.some((e) => e.includes("semantic.minCosine")), true);
    });

    it("should reject non-finite fusion settings", () => {
      const semantic = { ...DEFAULT_CONFIG.semantic, weight: NaN, minCosine: Infinity };
      const errors = validateConfig({ ...DEFAULT_CONFIG, semantic });
      for (const key of ["weight", "minCosine"]) {
        assert.ok(errors.some(error => error.startsWith(`semantic.${key} `)));
      }
    });

    it("should keep lexical configuration usable with an unsupported embedder name", () => {
      const semantic = { ...DEFAULT_CONFIG.semantic, embedder: "unconfigured:model" };
      assert.deepStrictEqual(validateConfig({ ...DEFAULT_CONFIG, semantic }), []);
    });

    it("should detect multiple errors", () => {
      const config = {
        ...DEFAULT_CONFIG,
        recall: {
          ...DEFAULT_CONFIG.recall,
          enabled: "yes" as any,
          maxResults: -1,
        },
        index: {
          ...DEFAULT_CONFIG.index,
          excludePaths: "not-array" as any,
        },
      };
      const errors = validateConfig(config);
      assert.strictEqual(errors.length >= 3, true);
    });
  });
});
