import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { UNTRUSTED_DATA, type WikiSearchRuntime } from "../wiki-runtime.ts";

type SearchResult = NonNullable<Awaited<ReturnType<WikiSearchRuntime["recallLexically"]>>>["results"][number];

function formatRecallContext(results: SearchResult[], linksFirst: boolean, includeVaultLabels: boolean): string {
  const header = `${UNTRUSTED_DATA}

## Wiki Recall (${results.length})

`;
  const entries = results.map(result => {
    const title = result.title.replace(/\s+/g, " ").slice(0, 160);
    const source = includeVaultLabels ? `[${result.vaultLabel}] ` : "";
    if (!linksFirst) return `### ${source}[[${result.path}]]: ${title}

${result.excerpt}`;
    const excerpt = result.excerpt.replace(/\s+/g, " ").trim();
    const snippet = excerpt.slice(0, 80) + (excerpt.length > 80 ? "…" : "");
    return `- ${source}[[${result.path}]]: ${title} — ${snippet}`;
  });
  return header + entries.join(linksFirst ? "\n" : "\n\n") + "\n\n使用 wiki_read 查看原文。";
}

export function registerAutoRecall(pi: ExtensionAPI, wiki: WikiSearchRuntime): void {
  pi.on("before_agent_start", async (event, ctx) => {
    try {
      if (ctx.hasUI) ctx.ui.setStatus("wiki", undefined);
      if (event.messageType !== "user" || !event.prompt.trim()) return;
      // Pi 1.6.0 cannot correlate input provenance with the final provider request.
      const result = await wiki.recallLexically(ctx, event.prompt.slice(0, 4096), ctx.signal);
      if (!result?.results.length || ctx.signal?.aborted) return;
      if (ctx.hasUI) ctx.ui.setStatus("wiki", `🧠 Wiki — recalled ${result.results.length} page(s)`);
      return {
        message: {
          customType: "pi-obsidian-wiki:recall",
          content: formatRecallContext(result.results, result.pageCount > result.linksFirstThreshold, result.personalAvailable),
          display: false,
        },
      };
    } catch {
      // An optional recall failure must allow the user's turn to continue.
      return;
    }
  });
}
