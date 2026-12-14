import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { wikiToolError, type WikiSearchRuntime } from "../wiki-runtime.ts";

export function registerWikiReindexEmbeddings(pi: ExtensionAPI, wiki: WikiSearchRuntime): void {
  pi.registerTool({
    name: "wiki_reindex_embeddings",
    label: "Wiki Reindex Embeddings",
    description: "仅在用户明确要求时运行。向已授权的向量服务分批发送当前 Obsidian 库的标题、别名、标签和有限摘要，增量更新 agent 私有向量索引，不修改库内文件。",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    parameters: Type.Object({
      force: Type.Optional(Type.Boolean({ description: "重新生成全部页面向量，不复用旧向量（默认 false）" })),
    }),
    async execute(_id, { force = false }, signal, _onUpdate, ctx) {
      try {
        const result = await wiki.reindex(ctx, force, signal, async vaultPath => {
          if (!ctx.hasUI) {
            return process.env.PI_WIKI_EMBEDDINGS_REINDEX_VAULT === vaultPath ? "allowed" : "confirmation-required";
          }
          return (await ctx.ui.confirm("允许 Wiki 语义回填？",
            `库：${JSON.stringify(vaultPath)}\n将向已授权的向量服务发送该库的有界标题、别名、标签和摘要。`, { signal }))
            ? "allowed" : "cancelled";
        });
        if (result.status === "confirmation-required") {
          return { isError: true, content: [{ type: "text", text: "无交互 UI 时，须由操作者将 PI_WIKI_EMBEDDINGS_REINDEX_VAULT 设置为当前库的规范化绝对路径。" }], details: result };
        }
        if (result.status === "cancelled") {
          return { isError: true, content: [{ type: "text", text: "用户未确认 Wiki 向量回填。" }], details: result };
        }
        const text = result.status === "disabled"
          ? "语义检索未启用，或当前库没有配置并授权向量服务。"
          : `向量索引已完成：共 ${result.total} 页，生成 ${result.embedded}，复用 ${result.skipped}，移除 ${result.pruned}。`;
        return { content: [{ type: "text", text }], details: result };
      } catch (error) {
        const failed = wikiToolError(signal?.aborted ? "已取消 Wiki 向量重建" : error);
        return { ...failed, details: { ...failed.details, status: signal?.aborted ? "cancelled" : "failed" } };
      }
    },
  });
}
