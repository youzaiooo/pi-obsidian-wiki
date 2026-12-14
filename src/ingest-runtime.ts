import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { lstatSync, realpathSync } from "node:fs";
import { createIngest } from "./ingest.mjs";
import { getProjectWikiVault } from "./wiki-runtime.ts";
import { parseWikiConfig } from "./config/config-loader.ts";

export function wikiIngestForContext(agentDir: string, ctx: ExtensionContext) {
  const getScope = () => {
    const { vault, config } = getProjectWikiVault(ctx);
    const cwd = realpathSync(ctx.cwd);
    const identity = [cwd, vault.root, vault.dotWiki].map(dir => {
      const stat = lstatSync(dir, { bigint: true });
      if (!stat.isDirectory()) throw new Error("Wiki 目录已变化");
      return `${stat.dev}/${stat.ino}`;
    }).join(":");
    return { cwd, vaultRoot: vault.root, identity, excludePaths: config.index.excludePaths };
  };
  const parseExcludes = (content: string) => parseWikiConfig(content).index.excludePaths;
  return Object.assign(createIngest({ agentDir, getScope, parseExcludes }), { getScope });
}
