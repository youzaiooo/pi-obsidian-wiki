import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { UNTRUSTED_DATA, wikiToolError, type WikiSearchRuntime } from "../wiki-runtime.ts";

export function registerWikiRead(pi: ExtensionAPI, wiki: WikiSearchRuntime): void {
  pi.registerTool({
    name: "wiki_read",
    label: "Wiki Read",
    description: "按库内相对路径读取 Markdown 页面。个人来源可用时，必须显式指定 vault；只读取所选来源。",
    promptSnippet: "展开阅读 wiki_search 或自动召回返回的页面，并传入来源标签",
    promptGuidelines: ["调用 wiki_read 时，从结果中复制相对路径并传入 vault 标签（project 或 personal）；未标注来源的结果传 project。个人来源可用时不能省略 vault。"],
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    parameters: Type.Object({
      path: Type.String({ minLength: 1, maxLength: 4096, description: "结果中所选来源内的 Markdown 相对路径" }),
      vault: Type.Optional(Type.Union([Type.Literal("project"), Type.Literal("personal")], {
        description: "页面来源标签，不能填写绝对路径。个人来源可用时必填；否则可省略并使用 project。",
      })),
      maxBytes: Type.Optional(Type.Integer({ minimum: 1, maximum: 100000, description: "最大读取字节数，默认 50000" })),
    }),
    async execute(_id, { path, vault, maxBytes = 50000 }, signal, _onUpdate, ctx) {
      try {
        signal?.throwIfAborted();
        const { page, vaultLabel } = await wiki.read(ctx, vault, path, maxBytes);
        signal?.throwIfAborted();
        const truncation = page.truncated ? `（已按 ${maxBytes} 字节上限截断）` : "";
        return {
          content: [{ type: "text", text: `${UNTRUSTED_DATA}

页面 ${vault ? `[${vaultLabel}] ` : ""}${page.path}${truncation}

${page.content}` }],
          details: { path: page.path, ...(vault ? { vaultLabel } : {}), truncated: page.truncated },
        };
      } catch (error) {
        return wikiToolError(error);
      }
    },
  });
}
