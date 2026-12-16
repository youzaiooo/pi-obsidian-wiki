import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { realpathSync } from "node:fs";
import { Type } from "typebox";
import { clipWikiDiagnostic, lintWikiVault } from "../index/lint.mjs";
import { inspectWikiStatus } from "../index/status.mjs";
import { UNTRUSTED_DATA, getProjectWikiVault } from "../wiki-runtime.ts";

const parameters = Type.Object({}, { additionalProperties: false });
const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

function diagnosticError(error: unknown, signal?: AbortSignal) {
  const fsError = error as NodeJS.ErrnoException | undefined;
  const code = fsError?.code;
  const causeCode = (fsError?.cause as NodeJS.ErrnoException | undefined)?.code;
  const [status, text] = signal?.aborted ? ["cancelled", "Wiki 诊断已取消，未返回报告。"]
    : code === "PROJECT_UNTRUSTED" ? ["untrusted", "当前项目尚未被 Pi 信任。"]
    : code === "VAULT_NOT_FOUND" ? ["no-vault", "当前目录及其父目录中未找到 .pi-wiki/ 目录。"]
    : code === "EACCES" || code === "EPERM" || causeCode === "EACCES" || causeCode === "EPERM"
      ? ["permission-denied", "没有读取 Wiki 诊断所需文件或目录的权限，未返回报告。"]
    : code === "SCAN_LIMIT" || code === "NOTE_TOO_LARGE" ? ["scan-limit", "超过 Wiki lint 的扫描或单页索引上限，未返回部分报告。"]
    : code === "SCOPE_CHANGED" ? ["scope-changed", "Wiki 诊断期间库范围发生变化，未返回报告。"]
    : ["failed", "无法安全完成 Wiki 诊断（配置无效、文件不可读或扫描时发生变化），未返回报告。"];
  return { isError: true, content: [{ type: "text" as const, text }], details: { status } };
}

export function registerWikiStatus(pi: ExtensionAPI, agentDir: string): void {
  pi.registerTool({
    name: "wiki_status",
    label: "Wiki Status",
    description: "查看当前可信 Obsidian 库及 agent 私有词法/向量快照状态。只读，不扫描页面、不重建索引、不探测远程服务。",
    promptSnippet: "显示当前 Wiki 的本地索引快照状态",
    annotations,
    parameters,
    async execute(_id, _params, signal, _onUpdate, ctx) {
      try {
        signal?.throwIfAborted();
        const { vault, config } = getProjectWikiVault(ctx, agentDir);
        const report = inspectWikiStatus(vault.root, realpathSync(agentDir), config, signal);
        const selectedExcludes = config.index.excludePaths.slice(0, 10);
        const vaultPath = clipWikiDiagnostic(vault.root, 1024);
        const indexDirectory = clipWikiDiagnostic(report.indexDirectory, 1024);
        const details = {
          ...report,
          vault: vaultPath,
          indexDirectory,
          scope: {
            autoRebuild: config.index.autoRebuild,
            excludedPaths: selectedExcludes.map(value => clipWikiDiagnostic(value)),
            excludedPathCount: config.index.excludePaths.length,
            truncated: vaultPath.length < vault.root.length || indexDirectory.length < report.indexDirectory.length ||
              selectedExcludes.length < config.index.excludePaths.length || selectedExcludes.some(value => value.length > 240),
          },
        };
        return { content: [{ type: "text", text: `${UNTRUSTED_DATA}\nWiki 快照状态（不是实时覆盖或服务连通性）：\n${JSON.stringify(details)}` }], details };
      } catch (error) {
        return diagnosticError(error, signal);
      }
    },
  });
}

export function registerWikiLint(pi: ExtensionAPI, agentDir: string): void {
  pi.registerTool({
    name: "wiki_lint",
    label: "Wiki Lint",
    description: "只读检查当前可信 Obsidian 库内的基本双链、候选歧义、重复名和无入链页。不修复、不写入报告或索引。",
    promptSnippet: "只读检查当前 Wiki 的基本双链和页面关系",
    annotations,
    parameters,
    async execute(_id, _params, signal, _onUpdate, ctx) {
      try {
        signal?.throwIfAborted();
        const { vault, config } = getProjectWikiVault(ctx, agentDir);
        const report = await lintWikiVault(vault.root, { excludePaths: config.index.excludePaths, signal });
        signal?.throwIfAborted();
        const current = getProjectWikiVault(ctx, agentDir);
        if (vault.root !== current.vault.root || JSON.stringify(config.index.excludePaths) !== JSON.stringify(current.config.index.excludePaths)) {
          throw Object.assign(new Error("Wiki 范围已变化"), { code: "SCOPE_CHANGED" });
        }
        const details = { ...report, scope: "current-vault-excludes-nested-vaults" };
        const { findings, ...summary } = details;
        const text = [UNTRUSTED_DATA,
          "本报告仅检查可见 Markdown 页面及受支持的双链；不是实时快照。断链仅表示目标不在该诊断视图，孤立仅指未找到有效跨页入链。",
          "章节锚点未验证；未支持的链接不作为断链报告。",
          JSON.stringify(summary), ...findings.map(row => JSON.stringify(row)),
        ].join("\n");
        return { content: [{ type: "text", text }], details };
      } catch (error) {
        return diagnosticError(error, signal);
      }
    },
  });
}
