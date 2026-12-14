# Phase 2 验收：单库语义读取

以 [Phase 1 Pi 1.6.0 复验](STAGE-1-ACCEPTANCE.md#pi-160-复验)为基线，新增可选的 OpenAI-compatible 向量检索。上游 `pi-llm-wiki@bc7b2ce` 的 legacy hybrid 和 `wiki_reindex_embeddings` 是行为参照；未移植其目录布局或 QMD。配置、授权和数据发送范围见 [README](../README.md#可选语义检索phase-2)。

## 行为及边界

| 场景 | 可验收行为 |
| --- | --- |
| 显式查询：默认、未授权、模型不受支持、无匹配的有效向量或权重为零 | 不发向量请求；继续使用 Phase 1 词法。项目还须通过 Pi 信任检查。父库扫描到嵌套 `.pi-wiki` 时，该子库页面不属于父库语义作用域。 |
| 语义候选与排序 | 无共同词项的假别名和改写可命中。分数为词法分加 `12 × weight × max(0, cosine)`；只有正余弦且达到 `minCosine` 的纯语义页可加入。融合后按得分和路径排序，再应用得分与数量限制。显式 `wiki_search` 使用融合。两个入口分别保留原有的阈值、链接优先和预览。 |
| 用户确认 | TUI/RPC 中每次回填都由宿主询问用户。无 UI 时，操作者须通过 `PI_WIKI_EMBEDDINGS_REINDEX_VAULT` 向该进程单独授权指定库。缺少确认或授权时无页面外发。 |
| 自动召回 | Pi 1.6.0 CLI／SDK 仅在 `before_agent_start` 执行本地词法召回，保留分数阈值、links-first 和原有会话消息行为。已有有效向量也不会自动发送向量查询。曾残留但未接入确认 UI 的语义授权接口已清除。可选 TUI 确认式语义自动召回目前 BLOCKED、未交付；不得将已有页面创建 PTY 确认测试误认为语义查询确认证据。宿主的空闲预热仍可能重放原有词法上下文。 |
| 向量失败 | 非有限、零、错维、缺项或重复响应索引不进入融合；接口错误和查询超时继续词法。已取消的显式查询不返回结果。查询限时 800 ms；128 项进程内缓存按运行作用域、服务、模型、维度和快照区分，不持久化查询。 |
| 显式增量重建 | 打开当前库的词法清单，以受限投影的 SHA-256、格式版本和服务/模型身份判定复用。同一请求最多 16 页，校验响应索引和统一维度（至多 4096）。单批限时 15 秒，回填网络流程总限时 120 秒。工具结果状态为 `success`、`disabled`、`failed`、`cancelled` 或 `confirmation-required`；成功包含 `total`、`embedded`、`skipped`、`pruned`（清理数相对于兼容旧快照）。 |
| 内容和作用域变化 | 查询只是用当前词法快照中投影摘要仍相同且属于当前 Vault 的向量；如果目录后来出现嵌套 `.pi-wiki` 标记，旧页面向量立即失效。等待查询服务期间会重新检查清单和配置。换端点或模型、编辑、删除、排除时，旧向量不会返回已经失效的页面。回填再次核对作用域和当前投影，发生相关变化不得发布。 |
| 私有缓存与竞争写入 | 向量文件是 `<agentDir>/extension-data/pi-obsidian-wiki/index/<vault-hash>/embeddings.json`（0600，最大 128 MiB）。同一目录的排他锁拒绝并发回填，用同目录临时文件原子替换；普通失败和取消保留原快照并清理临时文件，读取不等回填。拒绝重定向的缓存路径。不承诺 OS 沙箱或断电持久性；进程异常退出可能留下 `embeddings.lock` 与临时文件，只在确认没有回填进程时清理后重试。 |

**未交付：确认式自动混合召回。** 试图恢复的可选 TUI 每次确认切片仍被阻塞：未通过 Pi 1.6.0 真实 PTY 验证归一化 query payload、端点和模型全量可见，短尺寸/resize fail-closed，也没有已实现的确认后信任、root、provider、选项及向量快照复核闭环。普通自动召回继续仅词法；不得发送自动语义查询。即使未来完成逐次确认，全自动模式仍受宿主限制：Pi 1.6.0 扩展 API 无法将输入来源可靠地绑定到某一次启动，也没有在所有上下文与 provider 请求变换之后的校验点；空闲预热还可重放转换后的请求。当前不将 `context_with_system` 视作最终请求，不基于文本匹配推断来源。具体状态见 [开发台账 #4](DEVELOPMENT-STATUS.md)。

若笔记内容变化后需要删除旧向量，先更新排除或删除相应页面，再显式回填清理；关闭语义只停止使用已经落盘的向量，不会擦除文件。及时检查未完成的回填与权限。请求限时不承诺整个同步目录扫描、评分或 JSON 存取的耗时上限。

## 离线验证

使用 Linux、Node.js 26.8.1、npm 12.0.2。本机安装包为 `@earendil-works/pi-coding-agent@1.6.0`。按 `pi-extension-dev-skill` 核对随包 API/声明：`getAgentDir()`、SDK 显式目录、项目可信检查、`before_agent_start` 的 Context/signal 和普通 `registerTool` 的 `execute`/`details`。按 `pi-runtime-layout` 第六节把安装目录、进程 agentDir、SDK agentDir 和扩展数据分开验收；宿主 fixture 不加载用户扩展或技能，凭据实例只有内存假数据。

- `npm test`：配置、旧检索、合成库与受控假 Fetch；覆盖无词项命中、排序/阈值、归一化查询缓存、增量、过期/损坏、尺寸及响应校验、超时/取消和竞争写入。
- `npm run test:pi -- /home/hermes/.pi/agent/install/releases/1.6.0/node_modules/@earendil-works/pi-coding-agent`：实际 Resource Loader、SDK/CLI 扩展入口和普通工具流水线，使用临时目录、内存假模型及严格拦截的向量 Fetch。验证嵌套库投影隔离、未确认零外发、确认后回填、不可用 provider 的词法降级、独立 agentDir 的显式查询缓存、重定向向量文件的拒绝，以及显式查询在超时前随 Pi 会话取消。有有效向量时，通过实际 CLI `@file` 拼接函数与宿主会话验证纯文本附件，并验证普通输入、技能、模板、图片、同文并发及 `handled`、后置上下文脱敏、steering 和工具后 follow-up 不自动外发向量查询；可缓存假模型验证结算后实际预热只重放原有词法上下文。
- `npm run test:regression`：两份仓库既有只读夹具，词法基线 30/30 条查询各至少一篇预期页进前 10；不把夹具内容发给向量服务。
- TypeScript 在临时副本中对照本机 Pi 1.6.0 声明检查；同时运行 `git diff --check`。

**假向量只证明接口和检索契约**：不证明真实 OpenAI 或本地实现的兼容性、相关性、真实模型使用召回资料的效果，也没有测量实际远端延迟。可选后台生命周期、真实模型试验、多库、QMD/维护和写入型能力不在本阶段范围内。
