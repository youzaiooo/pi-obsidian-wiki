import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { wikiToolError, type WikiSearchRuntime } from "../wiki-runtime.ts";

export function registerWikiReindex(pi: ExtensionAPI, wiki: WikiSearchRuntime): void {
  pi.registerTool({
    name: "wiki_reindex",
    label: "Wiki Reindex",
    description: "仅在用户明确要求时重建当前可信 Obsidian 库的 agent 私有词法快照。扫描当前范围，增量复用未变化页面；force 只强制重解析词法索引项。不会改笔记或访问网络，也不重建向量索引。",
    promptSnippet: "显式重建当前 Wiki 的本地词法索引",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    parameters: Type.Object({
      force: Type.Optional(Type.Boolean({ description: "强制重新解析所有当前索引页（默认 false）" })),
    }, { additionalProperties: false }),
    async execute(_id, { force = false }, signal, onUpdate, ctx) {
      try {
        const result = await wiki.reindexLexical(ctx, force, signal, progress => {
          onUpdate?.({ content: [{ type: "text", text: `Wiki 词法索引：${JSON.stringify(progress)}` }], details: progress });
        });
        return { content: [{ type: "text", text: `词法快照重建完成：${result.total} 页；新增 ${result.added}，更新 ${result.updated}，复用 ${result.reused}，移除 ${result.removed}。` }], details: result };
      } catch (error) {
        const status = signal?.aborted ? "cancelled" : "failed";
        const failed = wikiToolError(signal?.aborted ? "Wiki 词法重建已取消，旧快照保持不变。" : error);
        return { ...failed, content: [{ type: "text", text: status === "cancelled"
          ? "Wiki 词法重建已取消，未报告成功；旧快照保持不变。"
          : `Wiki 词法重建失败，未报告部分索引：${error instanceof Error ? error.message : String(error)}` }],
          details: { ...failed.details, status } };
      }
    },
  });
}
