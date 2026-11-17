/**
 * Auto-recall - Automatic knowledge injection via before_agent_start hook
 * 
 * This is the CORE VALUE of pi-obsidian-wiki:
 * - Users don't need to remember to call wiki_search
 * - Relevant knowledge is automatically injected
 * - Transparent, efficient, seamless
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { detectVault, loadConfig } from "../config/index.ts";
import { loadIndex } from "../index/storage.mjs";
import { buildAndSaveIndex } from "../index/builder.mjs";
import { search } from "../search/recall.mjs";

/**
 * Search result type (from recall.mjs)
 */
interface SearchResult {
  path: string;
  title: string;
  excerpt: string;
  score: number;
  tags?: string[];
  inboundLinks?: number;
  linksOut?: number;
  sources?: string[];
}

interface SearchResponse {
  results: SearchResult[];
  query: string;
  totalMatches: number;
  vault: string;
}

/**
 * Format recall context for injection
 * 
 * @param results - Search results
 * @param linksFirst - Use links-first mode (compact)
 * @returns Formatted markdown context
 */
function formatRecallContext(
  results: SearchResult[],
  linksFirst: boolean
): string {
  if (results.length === 0) {
    return "";
  }

  let output = `## Wiki Recall (${results.length} page${results.length === 1 ? "" : "s"})\n\n`;

  if (linksFirst) {
    // Links-first mode: compact, 80-char snippet
    for (const r of results) {
      const snippet = r.excerpt
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
      output += `- [[${r.path}]]: ${r.title}`;
      if (snippet) {
        output += ` — ${snippet}${r.excerpt.length > 80 ? "..." : ""}`;
      }
      output += "\n";
    }
    output += "\n💡 Use wiki_read for full content\n";
  } else {
    // Full preview mode: complete excerpts
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      output += `### ${i + 1}. [[${r.path}]]: ${r.title}\n\n`;
      output += `${r.excerpt}\n\n`;
      if (i < results.length - 1) {
        output += "---\n\n";
      }
    }
  }

  return output;
}

/**
 * Register auto-recall on before_agent_start hook
 * 
 * CORE VALUE: Automatically inject relevant wiki pages before each agent turn
 * 
 * @param pi - Extension API
 */
export function registerAutoRecall(pi: ExtensionAPI): void {
  pi.on("before_agent_start", async (event: any, ctx: any) => {
    try {
      // 1. Detect vault
      const vault = detectVault(ctx.cwd);
      if (!vault) {
        // No vault found - silent skip (not an error)
        return;
      }

      // 2. Load config
      let config;
      try {
        config = loadConfig(vault);
      } catch (error) {
        // Config load failed - silent skip
        console.warn("[pi-obsidian-wiki] Config load failed, skipping auto-recall");
        return;
      }

      // 3. Check if recall is enabled
      if (!config.recall.enabled) {
        return;
      }

      // 4. Load or build index (graceful degradation)
      let index;
      try {
        const loadResult = loadIndex(vault.root);
        if (!loadResult.valid) {
          // Index invalid - try to rebuild if auto-rebuild is enabled
          if (config.index.autoRebuild) {
            try {
              index = buildAndSaveIndex(vault.root);
              console.log(
                `[pi-obsidian-wiki] Index rebuilt: ${Object.keys(index.files).length} files`
              );
            } catch (rebuildError) {
              // Rebuild failed - silent skip
              console.warn(
                "[pi-obsidian-wiki] Index rebuild failed, skipping auto-recall"
              );
              return;
            }
          } else {
            // Auto-rebuild disabled - silent skip
            return;
          }
        } else {
          index = loadResult.index;
        }
      } catch (loadError) {
        // Index load failed - silent skip
        console.warn("[pi-obsidian-wiki] Index load failed, skipping auto-recall");
        return;
      }

      // 5. Search for relevant pages
      let searchResult: SearchResponse;
      try {
        searchResult = await search(vault.root, event.prompt, {
          limit: config.recall.maxResults,
          minScore: config.recall.minScore,
        });
      } catch (searchError) {
        // Search failed - silent skip
        console.warn("[pi-obsidian-wiki] Search failed, skipping auto-recall");
        return;
      }

      // 6. Check if any results
      if (!searchResult.results || searchResult.results.length === 0) {
        // No results - silent skip
        return;
      }

      // 7. Decide links-first or full preview
      const pageCount = Object.keys(index.files).length;
      const linksFirst = pageCount > config.recall.linksFirstThreshold;

      // 8. Format context
      const context = formatRecallContext(searchResult.results, linksFirst);

      if (!context) {
        return;
      }

      // 9. Show status (if UI available)
      if (ctx.hasUI && ctx.ui && ctx.ui.setStatus) {
        try {
          ctx.ui.setStatus(
            "wiki",
            `🧠 Wiki — recalled ${searchResult.results.length} page(s)`
          );
        } catch (uiError) {
          // UI error - don't block, just log
          console.warn("[pi-obsidian-wiki] UI status failed:", uiError);
        }
      }

      // 10. Inject as tail message (keep prompt cache stable)
      return {
        message: {
          role: "user",
          content: context,
        },
      };
    } catch (error) {
      // Top-level catch: NEVER let auto-recall break agent turn
      console.error("[pi-obsidian-wiki] Auto-recall failed:", error);
      return; // Silent skip
    }
  });
}
