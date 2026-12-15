import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import { Check } from "typebox/value";

const operations = ["wiki_search", "wiki_read", "wiki_status", "wiki_lint", "wiki_reindex", "wiki_reindex_embeddings", "wiki_ensure_page", "wiki_write"] as const;
const outcomes = ["success", "error", "cancelled", "skipped"] as const;
const parameters = Type.Object({
  mode: Type.Enum(["trajectory", "observe", "retro"], { description: "有序轨迹预览、操作/结果计数、Markdown 复盘草稿" }),
  packet: Type.Object({
    version: Type.Literal(1),
    events: Type.Array(Type.Object({
      operation: Type.Enum(operations),
      result: Type.Enum(outcomes),
      durationMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 86_400_000 })),
    }, { additionalProperties: false }), { maxItems: 100, description: "按调用者给出的顺序排列；最多 100 条" }),
  }, { additionalProperties: false }),
}, { additionalProperties: false });

type EventPacket = Static<typeof parameters>["packet"];

const emptyCounts = () => ({ success: 0, error: 0, cancelled: 0, skipped: 0 } satisfies Record<typeof outcomes[number], number>);

function summarize({ version, events }: EventPacket) {
  const byResult = emptyCounts();
  const counts = new Map<typeof operations[number], ReturnType<typeof emptyCounts>>();
  for (const { operation, result } of events) {
    const row = counts.get(operation) ?? emptyCounts();
    row[result]++;
    counts.set(operation, row);
    byResult[result]++;
  }
  const byOperation = operations.flatMap(operation => {
    const row = counts.get(operation);
    return row ? [{ operation, ...row }] : [];
  });
  return { version, total: events.length, byResult, byOperation };
}

function renderRetro(packet: EventPacket, report: ReturnType<typeof summarize>): string {
  const { total, byResult, byOperation } = report;
  return [
    "# Wiki 复盘草稿",
    "",
    `仅基于调用者提供的 v${packet.version} 事件，并非完整审计记录。`,
    `共 ${total} 条：${outcomes.map(result => `${result} ${byResult[result]}`).join("、")}。`,
    "",
    "## 操作与结果",
    "",
    "| 操作 | success | error | cancelled | skipped |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...byOperation.map(row => `| \`${row.operation}\` | ${outcomes.map(result => row[result]).join(" | ")} |`),
    "",
    "## 事件顺序",
    "",
    ...(total === 0 ? ["无事件。"] : packet.events.map(({ operation, result, durationMs }, index) =>
      `${index + 1}. \`${operation}\` → ${result}${durationMs === undefined ? "" : `（${durationMs} ms）`}`)),
    "",
    "## 待人工补充",
    "",
    "- 补充背景、原因和后续行动；事件包不提供这些信息。",
  ].join("\n");
}

export function registerWikiEventReport(pi: ExtensionAPI): void {
  pi.registerTool<typeof parameters, unknown>({
    name: "wiki_event_report",
    label: "Wiki Event Report",
    description: "仅处理调用者提供的有序 v1 Wiki 事件包：轨迹预览、观察计数或 Markdown 复盘草稿。工具本身不采集、读写文件、联网或调用模型；参数和结果可能由 Pi 会话保存。",
    promptSnippet: "用调用者提供的 Wiki 事件预览轨迹、汇总计数或起草复盘",
    promptGuidelines: ["仅在用户明确要求时用 wiki_event_report 处理其提供的结构化事件；不要从会话、Vault 或日志提取事件，也不要提交敏感数据。"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    parameters,
    prepareArguments(args) {
      // Pi's normal validator can coerce input. Check first so malformed packets are rejected, not repaired.
      if (!Check(parameters, args)) throw new Error("Wiki 事件参数无效：需要有效的 mode 和 v1 事件包（最多 100 条）。");
      return args;
    },
    async execute(_id, { mode, packet }, signal) {
      signal?.throwIfAborted();
      if (mode === "trajectory") {
        const { version, events } = packet;
        const normalized = { version, events: events.map(({ operation, result, durationMs }) =>
          durationMs === undefined ? { operation, result } : { operation, result, durationMs }) };
        return { content: [{ type: "text", text: JSON.stringify(normalized, null, 2) }], details: { mode, packet: normalized } };
      }
      const report = summarize(packet);
      const text = mode === "retro" ? renderRetro(packet, report) : JSON.stringify(report, null, 2);
      return { content: [{ type: "text", text }], details: { mode, report } };
    },
  });
}
