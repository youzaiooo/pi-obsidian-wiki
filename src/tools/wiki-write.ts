import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { writeVaultPage } from "../vault-write.mjs";
import { getProjectWikiVault, wikiToolError, type WikiSearchRuntime } from "../wiki-runtime.ts";

export function registerWikiWrite(pi: ExtensionAPI, wiki: WikiSearchRuntime, agentDir: string): void {
  pi.registerTool({
    name: "wiki_write",
    label: "Wiki Write",
    description: "在当前项目 Wiki 中新建或修改 Markdown 页面。默认 upsert：不存在就创建，存在就更新并自动备份到 `.pi-wiki/backups/`。另支持仅新建 create、追加 append、在指定标题下插入 section。无需额外授权或确认，写入后刷新词法索引。",
    promptSnippet: "新建或修改当前 Obsidian Wiki 页面",
    promptGuidelines: [
      "修改已有页面之前先用 wiki_read 查看原文；wiki_write 会自动备份旧版本到 .pi-wiki/backups/。",
      "向已有页面补充内容优先使用 append 或 section 模式，只有用户要求整页重写时才用 upsert。",
    ],
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    parameters: Type.Object({
      path: Type.String({ minLength: 1, maxLength: 4096, description: "库内 Markdown 相对路径，如 entities/foo.md" }),
      content: Type.String({ minLength: 1, maxLength: 4 * 1024 * 1024, description: "Markdown 内容" }),
      mode: Type.Optional(Type.Union([
        Type.Literal("upsert"),
        Type.Literal("create"),
        Type.Literal("append"),
        Type.Literal("section"),
      ], { description: "upsert（默认，新建或覆盖更新）、create（仅新建）、append（末尾追加）、section（插入到指定标题下）" })),
      heading: Type.Optional(Type.String({ minLength: 1, maxLength: 200, description: "section 模式使用的标题名，例如 来源" })),
    }),
    async execute(_id, params, signal, _update, ctx) {
      try {
        signal?.throwIfAborted();
        const { vault, config } = getProjectWikiVault(ctx, agentDir);
        const outcome = writeVaultPage({
          vaultRoot: vault.root,
          relativePath: params.path,
          content: params.content,
          mode: params.mode ?? "upsert",
          heading: params.heading,
          excludePaths: config.index.excludePaths,
        });
        let index = "unchanged";
        if (outcome.status !== "unchanged") {
          try { await wiki.reindexLexical(ctx, false, signal); index = "updated"; }
          catch { index = "pending"; }
        }
        const labels: Record<string, string> = { created: "已创建", updated: "已更新", unchanged: "内容未变化" };
        const backup = outcome.backup ? `（旧版备份：${outcome.backup}）` : "";
        const suffix = index === "pending" ? " 索引刷新失败，可调用 wiki_reindex 重试。" : "";
        return {
          content: [{ type: "text", text: `${labels[outcome.status]}：${outcome.path}${backup}${suffix}` }],
          details: { ...outcome, index },
        };
      } catch (error) {
        return wikiToolError(error);
      }
    },
  });
}
