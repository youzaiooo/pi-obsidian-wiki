import { getAgentDir, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { isAbsolute } from "node:path";
import { registerAutoRecall } from "./lifecycle/index.ts";
import { registerWikiEnsurePage, registerWikiEventReport, registerWikiLint, registerWikiRead, registerWikiReindex, registerWikiReindexEmbeddings, registerWikiSearch, registerWikiStatus, registerWikiWrite } from "./tools/index.ts";
import { createWikiSearchRuntime } from "./wiki-runtime.ts";
import { registerWikiIngest } from "./tools/wiki-ingest.ts";

function registerWiki(pi: Parameters<ExtensionFactory>[0], agentDir: string) {
  if (!isAbsolute(agentDir)) throw new Error("Wiki 扩展需要绝对的 agentDir");
  const wiki = createWikiSearchRuntime(agentDir);
  registerAutoRecall(pi, wiki);
  registerWikiSearch(pi, wiki);
  registerWikiWrite(pi, wiki, agentDir);
  registerWikiRead(pi, wiki);
  registerWikiEnsurePage(pi, wiki, agentDir);
  registerWikiReindexEmbeddings(pi, wiki);
  registerWikiReindex(pi, wiki);
  registerWikiStatus(pi, agentDir);
  registerWikiLint(pi, agentDir);
  registerWikiEventReport(pi);
  registerWikiIngest(pi, agentDir);
}

/** SDK callers supply their loader/session agentDir for indexes and per-agent private data. */
export function createWikiExtension({ agentDir }: { agentDir: string }): ExtensionFactory {
  return pi => registerWiki(pi, agentDir);
}

// Standard CLI uses this same process-level agent choice.
const cli: ExtensionFactory = pi => registerWiki(pi, getAgentDir());
export default cli;
