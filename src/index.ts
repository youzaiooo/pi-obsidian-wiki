import { getAgentDir, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { isAbsolute } from "node:path";
import { registerAutoRecall } from "./lifecycle/index.ts";
import { registerWikiEnsurePage, registerWikiEventReport, registerWikiLint, registerWikiRead, registerWikiReindex, registerWikiReindexEmbeddings, registerWikiSearch, registerWikiStatus } from "./tools/index.ts";
import { createWikiSearchRuntime } from "./wiki-runtime.ts";
import { registerWikiIngest } from "./tools/wiki-ingest.ts";

function registerWiki(pi: Parameters<ExtensionFactory>[0], agentDir: string) {
  if (!isAbsolute(agentDir)) throw new Error("Wiki 扩展需要绝对的 agentDir");
  const wiki = createWikiSearchRuntime(agentDir);
  registerAutoRecall(pi, wiki);
  registerWikiSearch(pi, wiki);
  registerWikiRead(pi, wiki);
  registerWikiReindexEmbeddings(pi, wiki);
  registerWikiReindex(pi, wiki);
  registerWikiStatus(pi, agentDir);
  registerWikiLint(pi);
  registerWikiEventReport(pi);
  return wiki;
}

/** SDK callers supply their loader/session agentDir for read-side features and cache maintenance. */
export function createWikiExtension({ agentDir }: { agentDir: string }): ExtensionFactory {
  return pi => {
    registerWiki(pi, agentDir);
    registerWikiIngest(pi, agentDir, false);
  };
}

// Standard CLI uses this same process-level agent choice. Loading this entry via
// an arbitrary SDK host is not evidence that its loader/session use that agent.
const cli: ExtensionFactory = pi => {
  const agentDir = getAgentDir();
  const wiki = registerWiki(pi, agentDir);
  registerWikiEnsurePage(pi, wiki);
  registerWikiIngest(pi, agentDir, true);
};
export default cli;
