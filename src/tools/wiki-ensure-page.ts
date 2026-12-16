import { parseFrontmatter, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { getProjectWikiVault, wikiToolError, type WikiSearchRuntime } from "../wiki-runtime.ts";
import { canonicalSlug, existingPage } from "../ingest-batch.mjs";
import { escapeMarkdown } from "../ingest.mjs";
import { writeVaultPage } from "../vault-write.mjs";
import { readIndexMarkdown, walkVaultMarkdown } from "../index/builder.mjs";
import { markdownForLinks } from "../index/lint.mjs";
import { belongsToNestedVault } from "../vault-files.mjs";
import { posix } from "node:path";

const pageTypes = { entity: "entities", concept: "concepts", synthesis: "syntheses", analysis: "analyses",
  requirement: "requirements", skill: "skills", case: "cases", summary: "summaries" };
const strict = { additionalProperties: false };
const reserved = new Set(["type", "title", "created", "updated", "sources", "id", "__proto__", "constructor", "prototype"]);
const headings: Record<string, string[]> = { entity: ["概述"], concept: ["定义"], synthesis: ["问题", "综合结论"], analysis: ["问题", "分析"],
  requirement: ["说明", "验收标准", "依赖"], skill: ["适用条件", "步骤", "注意事项"], case: ["任务", "方法", "结果"], summary: ["摘要"] };
const legacyParameters = Type.Object({
  path: Type.String({ minLength: 1, maxLength: 1024 }),
  content: Type.String({ minLength: 1, maxLength: 65536 }),
  format: Type.Optional(Type.Union([Type.Literal("text"), Type.Literal("template")])),
}, strict);
const canonicalParameters = Type.Object({
  type: Type.String({ minLength: 1, maxLength: 64 }),
  title: Type.String({ minLength: 1, maxLength: 180 }),
  content: Type.Optional(Type.String({ maxLength: 65536 })),
  sources: Type.Optional(Type.Array(Type.String({ pattern: "^[a-f0-9]{64}$" }))),
}, strict);

export function registerWikiEnsurePage(pi: ExtensionAPI, wiki: WikiSearchRuntime, agentDir: string): void {
  pi.registerTool({
    name: "wiki_ensure_page",
    label: "Wiki Ensure Page",
    description: "通过 path/content 新建单页，或用 type/title 查找或创建规范页。只新建、不覆盖已有页面；修改已有页面请用 wiki_write。",
    promptSnippet: "仅在用户明确要求新建单页、且预期内容已由用户提供时创建合成 Wiki 页",
    promptGuidelines: ["先搜索已有页面。只在用户明确要求时创建页面。资料批量摄取用 wiki_commit_ingest。"],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    parameters: Type.Union([legacyParameters, canonicalParameters]),
    async execute(_id, params, signal, _onUpdate, ctx) {
      try {
        const { vault, config } = getProjectWikiVault(ctx, agentDir);
        let path: string;
        let content: string;
        let format: "text" | "template" = "text";
        const canonical = "type" in params;
        const wikilinkIssues: string[] = [];
        if (canonical) {
          const folder = Object.hasOwn(pageTypes, params.type) ? pageTypes[params.type as keyof typeof pageTypes]
            : Object.hasOwn(config.ingestion.customTypes, params.type) ? config.ingestion.customTypes[params.type] : undefined;
          const title = params.title.trim();
          if (!folder || !title || /[\p{C}\p{Zl}\p{Zp}]/u.test(title)) throw new Error("页面类型或标题无效");
          path = `${folder}/${canonicalSlug(title)}.md`;
          if (existingPage({ vaultRoot: vault.root, excludePaths: config.index.excludePaths }, path, title)) {
            return { content: [{ type: "text", text: `已有页面 ${path}` }], details: { status: "exists", path, created: false } };
          }
          const date = new Date().toISOString().slice(0, 10);
          const metadata = ["---", `type: ${params.type}`, `title: ${JSON.stringify(title)}`, `created: ${date}`, `updated: ${date}`];
          if (params.sources?.length) metadata.push("sources:", ...[...new Set(params.sources)].map(id => `  - ${id}`));
          let body = params.content?.replace(/\r\n?/gu, "\n").trim() ?? "";
          if (body.startsWith("---\n")) {
            if (!/(?:^|\n)---(?:\n|$)/u.test(body.slice(4))) throw new Error("Markdown frontmatter 缺少结束标记");
            const parsed = parseFrontmatter(body);
            if (!parsed.frontmatter || typeof parsed.frontmatter !== "object" || Array.isArray(parsed.frontmatter)) throw new Error("Markdown frontmatter 须为映射");
            for (const [key, value] of Object.entries(parsed.frontmatter)) {
              if (reserved.has(key) || !/^[A-Za-z][\w-]*$/u.test(key)) continue;
              metadata.push(`${key}: ${JSON.stringify(value)}`);
            }
            body = parsed.body.trim();
          }
          const mode = config.ingestion.wikilinkValidation;
          const links = [...markdownForLinks(body, true).matchAll(/(?<![\\\[])\[\[([^\[\]\n]+)\]\]/gu)];
          if (links.length && mode !== "off") {
            const byName = new Map<string, string[]>();
            const files = new Set<string>([path]);
            for (const entry of walkVaultMarkdown(vault.root, config.index.excludePaths, signal)) {
              if (entry.kind !== "page" || !entry.path || belongsToNestedVault(vault.root, entry.path)) continue;
              files.add(entry.path);
              const { content: note } = readIndexMarkdown(vault.root, entry.path, entry.stat);
              let aliases: unknown;
              try { aliases = parseFrontmatter(note).frontmatter?.aliases; }
              catch { continue; }
              for (const alias of Array.isArray(aliases) ? aliases : [aliases]) {
                if (typeof alias !== "string" || !alias.trim()) continue;
                const choices = byName.get(alias) ?? [];
                if (!choices.includes(entry.path)) choices.push(entry.path);
                byName.set(alias, choices);
              }
            }
            for (const file of files) {
              const name = posix.basename(file, ".md");
              const choices = byName.get(name) ?? [];
              if (!choices.includes(file)) choices.push(file);
              byName.set(name, choices);
            }
            const replacements: { at: number; length: number; value: string }[] = [];
            for (const link of links) {
              const raw = link[1];
              const separator = raw.search(/[#|]/u);
              const target = (separator < 0 ? raw : raw.slice(0, separator)).trim().replace(/\.md$/u, "");
              const relative = /^\.{1,2}\//u.test(target);
              const candidate = relative ? posix.normalize(posix.join(posix.dirname(path), target)) : target;
              const matches = !target && raw.startsWith("#") ? [path] : target.includes("/")
                ? (files.has(`${candidate}.md`) ? [`${candidate}.md`] : []) : byName.get(target) ?? [];
              if (matches.length !== 1) { wikilinkIssues.push(target); continue; }
              if (mode === "normalize") replacements.push({ at: link.index, length: link[0].length,
                value: `[[${matches[0].slice(0, -3)}${separator < 0 ? "" : raw.slice(separator)}]]` });
            }
            for (const edit of replacements.reverse()) body = body.slice(0, edit.at) + edit.value + body.slice(edit.at + edit.length);
          }
          if (wikilinkIssues.length && mode === "strict") return {
            content: [{ type: "text", text: `双链缺失或歧义：${wikilinkIssues.join("、")}` }],
            details: { status: "link-validation", path, wikilinkIssues }, isError: true,
          };
          const sections = Object.hasOwn(headings, params.type) ? headings[params.type] : ["说明"];
          const template = [...sections, "相关页面"].map(section => `## ${section}`).join("\n\n");
          content = metadata.concat(["---", "", `# ${escapeMarkdown(title)}`, "", body || template, ""]).join("\n");
          if (wikilinkIssues.length) ctx.ui.notify(`存在 ${wikilinkIssues.length} 个缺失或歧义双链`, "warning");
        } else {
          ({ path, content, format = "text" } = params);
        }
        if (format === "template") {
          const firstLine = content.split(/\r\n?|\n/u).find(line => line.trim());
          if (!/^ {0,3}#{1,6}[ \t]+\S/u.test(firstLine ?? "")) throw new Error("template 格式首行需要 Markdown 标题");
        }
        const result = writeVaultPage({ vaultRoot: vault.root, relativePath: path, content,
          mode: "create", excludePaths: config.index.excludePaths });
        if (canonical && result.status === "created") {
          try { await wiki.reindexLexical(ctx, false, signal); }
          catch { ctx.ui.notify("页面已创建，词法索引可用 wiki_reindex 重试。", "warning"); }
        }
        const text = result.status === "created" ? `已创建：${result.path}` : `内容未变化：${result.path}`;
        return { content: [{ type: "text", text }], details: { status: result.status, path: result.path,
          ...(canonical ? { created: result.status === "created", wikilinkIssues } : {}) } };
      } catch (error) {
        return wikiToolError(error);
      }
    },
  });
}
