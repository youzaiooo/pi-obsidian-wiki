import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { UNTRUSTED_DATA, wikiToolError, type WikiSearchRuntime } from "../wiki-runtime.ts";

export function registerWikiSearch(pi: ExtensionAPI, wiki: WikiSearchRuntime): void {
  pi.registerTool({
    name: "wiki_search",
    label: "Wiki Search",
    description: "搜索当前项目 Wiki；personal/all 仅在项目受信任且 .pi-wiki/config.json 明确配置 personalVault 时包含个人来源。个人来源仅词法检索。",
    promptSnippet: "搜索当前 Obsidian 知识库",
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    parameters: Type.Object({
      query: Type.String({ minLength: 1, maxLength: 4096, description: "搜索词" }),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, description: "结果数量，默认 10" })),
      vault: Type.Optional(Type.Union([Type.Literal("project"), Type.Literal("personal"), Type.Literal("all")], { description: "来源；personal/all 需项目配置明确授权，默认 all" })),
    }),
    async execute(_id, { query, limit = 10, vault = "all" }, signal, _onUpdate, ctx) {
      try {
        signal?.throwIfAborted();
        if (!query.trim()) throw new Error("搜索词不能为空");
        const result = await wiki.search(ctx, query.trim(), limit, signal, vault);
        const linksFirst = result.pageCount > result.linksFirstThreshold || limit > 10;
        const lines = result.results.map(item => {
          const excerpt = linksFirst ? item.excerpt.replace(/\s+/g, " ").trim() : item.excerpt;
          const preview = linksFirst && excerpt.length > 80 ? excerpt.slice(0, 80) + "…" : excerpt;
          const metadata = linksFirst ? "" : `
得分 ${item.score.toFixed(2)} · 入链 ${item.inboundLinks} · 出链 ${item.linksOut}
标签 ${item.tags.join(", ") || "无"} · 来源 ${item.sources.join(", ") || "无"}`;
          return `- ${result.counts.length > 1 || vault !== "all" ? `[${item.vaultLabel}] ` : ""}${item.title} — ${item.path}${metadata}
  ${preview}`;
        });
        const summary = `已索引 ${result.pageCount} 页，匹配 ${result.totalMatches} 页，返回 ${lines.length} 页。`;
        return {
          content: [{ type: "text", text: [UNTRUSTED_DATA, summary, lines.join("\n\n") || "未找到匹配的页面。"].join("\n\n") }],
          details: { query: query.trim(), totalMatches: result.totalMatches, returned: lines.length, vault: result.projectVault, linksFirst,
            ...(result.counts.length > 1 || (vault !== "project" && result.personalAvailable) ? { counts: result.counts, vaultScope: vault, personalAvailable: result.personalAvailable, pageCount: result.pageCount } : {}) },
        };
      } catch (error) {
        return wikiToolError(error);
      }
    },
  });
}
