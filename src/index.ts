/**
 * pi-obsidian-wiki Extension Entry (v3 - Production-Ready)
 * 
 * Core Value: Automatic knowledge injection via before_agent_start hook
 * Secondary: Explicit wiki_search and wiki_read tools
 * 
 * Architecture:
 * - Lifecycle Layer: Auto-recall (before_agent_start hook)
 * - Config Layer: Vault detection (ctx.cwd) and configuration
 * - Tools Layer: wiki_search and wiki_read (explicit search)
 * - Index/Search Layer: TF-IDF indexing and recall (from v2)
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerAutoRecall } from "./lifecycle/index.ts";
import { wikiSearchTool, wikiReadTool } from "./tools/index.ts";

/**
 * Extension initialization
 * 
 * @param pi - Extension API provided by Pi
 */
export default function (pi: ExtensionAPI) {
  try {
    // 1. Register before_agent_start hook (CORE VALUE)
    //    Automatically inject relevant wiki pages before each agent turn
    //    Users don't need to remember to call wiki_search
    registerAutoRecall(pi);

    // 2. Register tools (SECONDARY)
    //    Explicit search when auto-recall isn't enough
    pi.registerTool(wikiSearchTool);
    pi.registerTool(wikiReadTool);

    console.log("[pi-obsidian-wiki] ✓ Extension loaded");
    console.log("[pi-obsidian-wiki]   - Auto-recall: enabled (before_agent_start)");
    console.log("[pi-obsidian-wiki]   - Tools: wiki_search, wiki_read");
    console.log("[pi-obsidian-wiki]   - Vault detection: automatic (ctx.cwd)");
  } catch (error) {
    console.error("[pi-obsidian-wiki] ✗ Extension initialization failed:", error);
    throw error;
  }
}
