# pi-obsidian-wiki

**Pi 的 Obsidian 知识库扩展**

默认搜索当前工作目录所属的单个 project Vault；可选 personal source 仅在当前 agent 私有 allowlist 明确授权时参与检索。搜索与读取的范围及来源标记遵循[多 Vault 约定](docs/MULTI-VAULT.md)。

Auto-inject relevant knowledge from your Obsidian vault into every conversation. No manual tool calls needed.

当前验收基线、未决事项与恢复条件见[开发状态台账](docs/DEVELOPMENT-STATUS.md)。

---

## 🎯 核心价值

**自动知识注入**（v3新增）：
- 用户提问时，**自动**搜索并注入相关wiki页面
- LLM无需记得调用工具，相关知识已在眼前
- 透明、高效、用户无感知

**辅助工具**：
- `wiki_search`：显式搜索（当自动召回不够时）
- `wiki_read`：读取完整页面内容
- `wiki_status`：查看当前库的 agent 私有索引快照，不触发重建
- `wiki_lint`：只读检查基本双链和页面关系
- `wiki_reindex`：显式增量重建当前库的 agent 私有词法快照
- `wiki_reindex_embeddings`：启用语义检索后，显式回填当前库的页面向量
- `wiki_event_report`：显式处理调用者提供的事件包，返回轨迹预览、观察计数或 Markdown 复盘草稿
- `wiki_ensure_page`：实验性 create-only 页面创建；默认拒绝，标准 Pi CLI 需由当前 agent 私有 grant 显式授权精确项目目录与 Wiki；不会覆盖
- `wiki_capture`、`wiki_inbox`、`wiki_ingest`：捕获原件与全文，分段读取并批量整理
- `wiki_review_ingest`、`wiki_commit_ingest`：审阅结构化结果，经授权发布来源、实体和概念页。也可继续使用既有单页提案流程。

---

## ✨ 核心特性

### 🧠 Auto-Recall（自动召回）
- **before_agent_start hook**：每次对话前自动注入相关知识
- **智能召回**：基于用户prompt搜索最相关的3个页面（可配置）
- **Links-first mode**：大vault（>50页）时使用紧凑模式，节省context
- **优雅降级**：索引失败、搜索失败都不会阻止对话

### 🔍 Vault自动检测
- **无需配置**：从`ctx.cwd`自动向上查找`.pi-wiki/`目录
- **项目感知**：切换项目自动切换vault
- **默认单 project Vault**：每次使用当前目录最近的一个库；可选 personal source 受当前 agent 私有 allowlist 限定，搜索和读取按[多 Vault 约定](docs/MULTI-VAULT.md)标记来源

### ⚙️ 灵活配置
- **Per-vault配置**：每个vault有独立的`.pi-wiki/config.json`
- **可配置选项**：
  - `recall.enabled`：启用/禁用自动召回
  - `recall.maxResults`：最大召回数量（默认3）
  - `recall.minScore`：最小得分阈值（默认5）
  - `recall.linksFirstThreshold`：links-first阈值（默认50）
  - `index.autoRebuild`：自动重建索引（默认true）

### 🎨 Context优化
- **Links-first mode**：vault>50页时，只显示链接+80字符snippet
- **Full preview mode**：小库显示较完整的摘要
- **按需展开**：提示用户使用`wiki_read`获取完整内容

### 运行边界
- 自动召回失败时跳过本轮注入，显式工具返回错误。
- Pi 的状态栏显示本轮召回数。
- 召回摘要和读取结果会进入 Pi 会话及模型请求。启用前请确认当前库适合发给所选模型。

---

## 🏗️ 架构（v3）

```
pi-obsidian-wiki (v3)
├── Lifecycle Layer       # 核心价值
│   └── auto-recall.ts    # before_agent_start hook
├── Config Layer          # Vault检测和配置
│   ├── vault-detection   # ctx.cwd → .pi-wiki/
│   ├── config-loader     # 配置加载和合并
│   └── defaults          # 默认配置
├── Tools Layer           # 辅助工具
│   ├── wiki-search.ts    # 显式搜索
│   ├── wiki-read.ts      # 读取完整页面
│   ├── wiki-event-report.ts # 显式离线事件报告
│   └── wiki-reindex-embeddings.ts  # 显式回填向量
└── Index/Search Layer    # 底层（v2保留）
    ├── parser            # Markdown解析
    ├── storage           # 索引存储
    ├── builder           # 索引构建
    ├── tokenizer         # 分词
    ├── scorer            # TF-IDF打分
    └── recall            # 召回逻辑
```

**与v2的重大变化**：
- **v2（工具驱动）**：用户/LLM需要显式调用`wiki_search`
- **v3（自动注入）**：knowledge自动注入，无需工具调用

---

## 🚀 快速开始

需要 Linux、Pi 和 Node.js 22.19+。当前摄取流程在 Pi 1.8.0 上验收。从 Vault 根目录创建标记并显式加载扩展，将示例路径替换为实际路径。

```sh
cd /path/to/obsidian-vault
mkdir -p .pi-wiki
pi --approve -e /path/to/pi-obsidian-wiki/src/index.ts
```

`--approve` 允许本次会话使用可信项目资源。对已信任的项目可省略。也可从 Vault 的子目录启动 Pi。提问时，扩展按提示词召回相关笔记。在需要更多候选或原文时，Pi 可调用 `wiki_search` 或 `wiki_read`。personal Vault 搜索需先由当前 agent 操作者手动配置私有 allowlist；请阅读 [多 Vault 搜索范围](docs/MULTI-VAULT.md)。项目仓库配置只能通过 `personalVault: true` 选择，不可授权任意本机路径。扩展不会替用户创建 allowlist，也不猜测个人库路径。

## 资料摄取与整理

用 `wiki_capture` 或 `/wiki-capture-file` 导入资料，再用 `/wiki-ingest` 开始后台合成或当前会话整理。原件和可提取全文独立保存在当前 agent 的私有来源包。长资料可分段整理和审阅，页面明确标出覆盖范围。标准 Pi CLI 经独立摄取 grant 和逐页确认，创建来源摘要、实体与概念页并刷新现有索引。普通 `wiki_ensure_page` 也可按类型与标题查找或创建规范页。既有 `wiki_propose` 和 `wiki_apply_proposal` 接口可继续使用。 [工具、命令、授权和格式](docs/INGESTION.md) · [上游能力对照与实测](docs/DEVELOPMENT-STATUS.md#当前唯一目标上游资料摄取与整理等价验收)

## 📊 配置选项

配置文件可选。以下是一个可直接保存为 `.pi-wiki/config.json` 的示例。

```json
{
  "recall": {
    "enabled": true,
    "maxResults": 3,
    "minScore": 5,
    "linksFirstThreshold": 50
  },
  "index": {
    "autoRebuild": true,
    "excludePaths": ["templates/"]
  }
}
```

- `recall.enabled` 关闭时仍可显式搜索和读取。
- `recall.minScore` 只用于自动召回。搜索会按得分返回最多 10 页，`limit` 可设为 1–50。
- `index.excludePaths` 接受库根相对路径。目录排除按路径前缀应用到搜索和读取。隐藏项、`raw/`、`@eaDir/`、`#recycle/` 和 `node_modules/` 默认跳过。
- `wiki_read` 接受结果中的 Markdown 相对路径，默认最多读取 50,000 字节。当前项目有可用的个人库时，必须同时传入 `vault: "project"` 或 `vault: "personal"`；省略时直接报错，不检查页面在哪个库。没有可用的个人库时，省略 `vault` 仍只读取项目库。索引单页上限为 4 MiB。

## 索引缓存

每次搜索检查笔记路径和文件元数据，仅重新解析有变化的页面。索引存放在当前 agent 的 `<agentDir>/extension-data/pi-obsidian-wiki/index/<vault-hash>/index.json`。CLI 以 Pi 的 agent 目录为准，默认是 `~/.pi/agent`。SDK 通过 `createWikiExtension({ agentDir })` 显式传入与 Resource Loader 和会话相同的目录。

默认情况下索引缺失、损坏或过期时会重建。若 `index.autoRebuild` 为 `false`，这些情况会使显式搜索报错，自动召回会跳过该轮。配置文件损坏时也按此方式降级。词法快照升级到 v3 后，旧快照会在下一次召回或搜索时按上述策略重新解析。关闭自动重建的库可显式调用 `wiki_reindex` 刷新。旧版 `~/.cache/pi-obsidian-wiki/` 里的索引由新版重新生成到 agent 目录。

## 可选：语义检索（Phase 2）

**默认只有词法检索。** 要启用混合排序，在 `.pi-wiki/config.json` 中加入 `semantic`。OpenAI-compatible 服务可以是 OpenAI 或自行运行的本地服务；扩展不会安装或下载模型。

```json
{
  "semantic": {
    "enabled": true,
    "embedder": "openai:text-embedding-3-small",
    "weight": 0.5,
    "minCosine": 0.2
  }
}
```

从库根启动 Pi，并由运行环境授权**这一个库**和明确的服务端点。以下为本地兼容服务示例；将 `embedder` 设为 `openai:<该服务的模型 ID>`，例如服务提供 `my-local-model` 时填 `openai:my-local-model`。

```sh
export PI_WIKI_EMBEDDINGS_VAULT="$(pwd -P)"
export PI_WIKI_EMBEDDINGS_BASE_URL="http://127.0.0.1:11434/v1"
pi --approve -e /path/to/pi-obsidian-wiki/src/index.ts
```

- `PI_WIKI_EMBEDDINGS_VAULT` 填解析符号链接后的 Vault 根目录绝对路径。仅信任项目不等于授权数据传输。未授权、未指定端点或 `semantic.embedder` 不受支持时，继续提供词法搜索、自动召回和原文读取。
- 基础 URL 后会拼接 `/embeddings`（OpenAI 的基础 URL 为 `https://api.openai.com/v1`）。远程端点须使用 HTTPS，HTTP 只允许回环地址，不跟随重定向。需要鉴权时由启动环境提供 `PI_WIKI_EMBEDDINGS_API_KEY`；本地无密钥服务可不设。**不要在库配置或 URL 内填写密钥。** 库配置不能指定端点；扩展不读取 Pi 凭据文件，也不会使用普通 `OPENAI_API_KEY` 隐式启用。
- **回填发送页面文本**。请显式调用 `wiki_reindex_embeddings`（参数 `{}`）。在 TUI/RPC 中，每次调用都需要用户确认。无交互 UI 的进程须另外由操作者将 `PI_WIKI_EMBEDDINGS_REINDEX_VAULT` 设为当前库的规范化绝对路径。此设置允许该进程对指定库调用回填工具，请仅在有意回填时使用。
- 请求包含当前库索引投影中的标题和摘要（各最多 240 个 UTF-16 代码单元）、前 12 个别名和前 12 个标签（各项最多 64 个代码单元），以及配置的模型 ID。标题缺失时可能取文件名。文件路径、来源字段、全文、附件和会话历史不属于请求字段。独立嵌套 Vault 的页面不参与父库回填或向量检索。仍请先确认投影是否适合发送，以及库范围和排除规则。
- **查询发送搜索词**。有兼容且仍有效的页面向量时，显式 `wiki_search` 发送规范化后的搜索词，最多 4096 个 UTF-16 代码单元。查询随 Pi 会话取消。
- **自动召回只使用本地词法检索。** 即使已授权向量服务且库有可用向量，普通提示、CLI `@file` 附件、技能／模板展开及扩展消息也不会作为自动向量查询发送。词法召回仍作为会话上下文提供给模型。需要混合检索时请显式调用 `wiki_search`。自动混合召回暂未对齐上游：宿主公开扩展 API 没有可关联的提交身份、最终请求校验边界或阻止单个临时上下文被空闲预热重放的可靠机制。
- 回填以 16 页为一批，仅重新生成新页、投影变化或格式/服务/模型不兼容的页。只编辑摘要以外的正文且投影不变时仍可复用。`{"force": true}` 忽略旧向量；如果服务在同一端点用相同模型 ID 替换了底层模型，应主动强制重建。工具等待完成并报告生成、复用与清理计数，显式回填可以刷新词法快照，即使关闭了 `index.autoRebuild`。本工具不改动库内文件。
- 向量保存在词法索引同目录的 `embeddings.json` 中，按 agent 目录与规范化 Vault 路径隔离，不存放在库内。删除、排除或投影已变化的页面不会使用旧向量；下次成功回填才会清理磁盘上的旧记录。异常、超时或取消不会公布部分结果。查询失败或无可用索引时继续词法排序；`weight: 0` 禁止向量查询，`minCosine` 只限制无词法命中的语义候选；两项均在 0–1 之间。

## 单库维护诊断（Phase 3 第一批）

两个工具都传 `{}`，由 Pi 信任检查后从当前目录选择最近的 Vault。它们不改笔记、配置或索引，不落盘报告，不发向量请求，也不询问回填授权。原有自动词法召回仍可在工具调用前独立执行正常的缓存刷新。

- **`wiki_status`**：查看当前 Vault、agent 私有索引目录、配置排除、词法快照页数和生成时间，以及向量快照、语义配置和本地目标授权状态。可区分缺失、无效、不可安全读取与超过检查上限；快照有效不代表内容新鲜或当前页面都有向量。无法本地确认的覆盖率、连通性和查询可用性标为未知。
- **`wiki_lint`**：在内存扫描当前库可安全读取的 `.md`，跳过配置排除、默认排除和独立嵌套 Vault；既有父库词法索引仍可覆盖子库页面。它报告简单 `[[双链]]` 找不到页、同名/别名歧义、重复名及没有可识别跨页入链的页。`[[路径|显示文字]]` 忽略显示文字，路径和别名区分大小写。章节链接只查页面部分，不验证锚点；常规 Markdown 链接、附件和块引用不作断链判定。扫描前后库可能变化；报告包含范围、计数和截断信息。

### 实验性页面创建（默认拒绝）

`wiki_ensure_page` 在 Pi 默认扩展入口可用；没有当前 agent 的有效私有授权时，执行即拒绝且不产生页面写入。写入使用标准 Pi CLI 加载路径：默认入口使用 Pi `getAgentDir()` 选择当前 agent。任意 SDK 自定义 loader/session/factory 没有可认证的 agent 身份绑定，不属于此写入能力的支持范围；显式 SDK 工厂仅提供只读及维护功能。本实现的边界是正常 CLI 启动、未篡改进程环境；不声称抵御进程内代码篡改。

授权文件由操作者在目标 agent 的私有扩展数据目录自行创建：`<agentDir>/extension-data/pi-obsidian-wiki/write-grant.json`。Pi 默认 agent 目录为 `~/.pi/agent`；若 CLI 以 `PI_CODING_AGENT_DIR` 选择了另一个 agent，则应在该目录配置。例：

```json
{"projectRoot":"/canonical/absolute/project-directory","vaultRoot":"/canonical/absolute/wiki-root"}
```

`projectRoot` 必须精确等于 Pi 当前信任作用域 `ctx.cwd` 的 canonical 路径；`vaultRoot` 必须精确等于从此目录向上发现的最近 `.pi-wiki` 所在 canonical Vault 根。一个文件只授权这一对路径；另一个 agent、目录或 Wiki 不继承此授权。agent 目录、`extension-data` 和 `extension-data/pi-obsidian-wiki/` 必须由当前用户拥有且为私有目录（0700），grant 必须由当前用户拥有、普通单链接文件、权限恰为 0600、大小不超过 4 KiB，并含且仅含上述两个精确路径字段。读取不会创建授权文件或目录。缺失、目录/文件权限不当、符号链接、硬链接、JSON 错误、字段错误或路径不匹配均默认拒绝。共享系统祖先目录允许常见 root-owned 或当前用户拥有的安全路径（如 sticky `/tmp`），但不允许不安全的可写祖先。

每次页面创建还要求 Pi 项目信任为真、UI 逐次确认；无 UI 时拒绝。授权与项目信任在确认、暂存写入/同步及发布前的复核检查点读取；若某个检查点观察到 grant 变更/撤权或信任失效，则拒绝继续发布。此为检查点语义，不是实时撤权：最后一次检查通过与硬链接发布之间存在不可消除的竞态，窗口内撤权仍可能与发布交错，不能保证撤权总能阻止发布。发布后发现状态变化会报告 `publication-uncertain`，保留已创建的最终目标，绝不自动删除该目标。只接受未隐藏、未排除、非嵌套 Wiki 的 `.md` 相对路径，正文非空、有效 UTF-8 且不超过 64 KiB；`text` 原样创建，`template` 另需 Markdown 标题。创建仅以排他方式发布，不覆盖已有页；不更新、CAS、undo、捕获或自动生成正文。工具仅返回相对路径与状态，不回显正文或绝对路径。个人 Vault 不可作写入目标。

写入当前仅为 Linux 实验性 create-only 实现，不是安全沙箱。使用同目录私有 staging 项和排他硬链接发布；绝不覆盖目标或删除最终目标，只清理本次 staging 项。发布后状态复核失败会如实报告 `publication-uncertain` 且不 unlink 最终路径。最后目录复核至发布 syscall 之间仍有目录移动竞态；没有跨进程锁、ACID 或通用原子恢复保证。标准 CLI 授权不等于抵御恶意进程内代码。更新/CAS/撤销及其他写入仍不支持。

### 显式词法重建

`wiki_reindex` 仅在明确要求维护时调用，接受可选 `{ force?: boolean }`。它始终扫描当前可信 Vault、应用当前排除项，并在本 agent 专属缓存中发布词法快照；不受 `index.autoRebuild=false` 阻挡，但普通搜索和自动召回仍遵循该开关。缺失/无效快照全量解析，正常模式增量复用未变化项并移除当前范围外旧项；`force: true` 只强制重新解析当前词法索引项，不触碰向量旁车、笔记、配置或网络。阶段与计数通过工具更新可见；只有原子发布成功才报告成功。取消、扫描/读取/预算/发布失败报告非成功且不返回部分索引。缓存仍位于 `<agentDir>/extension-data/pi-obsidian-wiki/index/<vault-hash>/index.json`。

维护能力仍不含多库、QMD、自动修复/落盘 lint 报告或自动混合召回。精确诊断规则、限制及验收见 [Phase 3 验收记录](docs/STAGE-3-ACCEPTANCE.md)。

## 显式离线事件报告

`wiki_event_report` 在正常 CLI 默认扩展入口和 SDK 的 `createWikiExtension({ agentDir })` 中可用。调用时直接提供结构化参数，例如：

```json
{
  "mode": "trajectory",
  "packet": {
    "version": 1,
    "events": [
      { "operation": "wiki_search", "result": "success", "durationMs": 12 },
      { "operation": "wiki_read", "result": "error" }
    ]
  }
}
```

用同一个 `packet` 切换 `mode`：

| 模式 | 返回 |
| --- | --- |
| `trajectory` | 规范化 JSON 预览（`details.packet`），保留事件顺序、重复项和已有耗时，不补造时间或事件。 |
| `observe` | JSON 报告（`details.report`），含 `total`、全包的 `byResult`，及每个出现过的操作的 `byOperation` 结果计数。没有出现的结果计为 0。 |
| `retro` | Markdown 复盘草稿，使用相同计数（`details.report`）并列出事件顺序，背景、原因和后续行动留待人工补充。 |

事件包只接受数字版本 `1` 和有序 `events` 数组（0–100 条）。每条必须有 `operation`（`wiki_search`、`wiki_read`、`wiki_status`、`wiki_lint`、`wiki_reindex`、`wiki_reindex_embeddings`、`wiki_ensure_page` 之一）及 `result`（`success`、`error`、`cancelled`、`skipped` 之一）；可选 `durationMs` 为 0–86,400,000 的整数毫秒。未知字段、自由文本、路径和不合规类型不属于格式；无效输入整体拒绝，不返回部分报告。报告是对所提交数据的描述，不证明这些操作实际发生过。

工具只在内存中处理参数，不读取文件、Vault、会话或日志，不自动采集、不调用模型、不联网、不保存、不写回 Wiki，也不需要当前目录有 Vault。**Pi 宿主仍可能将工具调用参数和结果保存到会话，并按正常流程把它们提供给会话模型。** 离线处理指工具本身，不是宿主保密或无记录保证；不要提交敏感数据。既有自动词法召回独立运行。

## 🧪 测试

```sh
npm test
npm run test:pi -- /path/to/node_modules/@earendil-works/pi-coding-agent
npm run test:regression
```

`npm test` 使用合成数据。宿主测试在临时目录中通过当前 Pi 的 Resource Loader、SDK 会话和内存假模型验证真实执行流程。用 `npm run test:tui-confirmation -- <Pi 包目录>` 验证真实 TUI 的接受与拒绝路径。回归测试使用 `test/fixtures/` 下已有的两份只读夹具，结果写入 `test/regression-phase1-results.json`。

实现与既有验证范围见 [Phase 1 验收记录](docs/STAGE-1-ACCEPTANCE.md#pi-160-复验)、[Phase 2 验收记录](docs/STAGE-2-ACCEPTANCE.md)和 [Phase 3 第一批验收记录](docs/STAGE-3-ACCEPTANCE.md)；当前问题、恢复条件及后续验收进度见[开发状态台账](docs/DEVELOPMENT-STATUS.md)。假向量验证检索契约，不代表真实模型的语义质量。

## 🎓 与zosmaai/pi-llm-wiki的对比

**对齐的核心特性**：
- ✅ before_agent_start自动召回
- ✅ ctx.cwd自动检测
- ✅ Links-first mode
- ✅ 优雅降级
- ✅ 状态反馈
- ✅ 配置管理

**简化的地方**（功能聚焦）：
- 标准 Obsidian Vault 使用 `.pi-wiki` 配置和 agent 私有摄取记录。
- 资料捕获由用户显式触发。observe 和 retro 仅处理手动提交的事件包。
- ❌ 不支持QMD
- ❌ 不支持自动采集 agent trajectories；只提供显式事件包的轨迹预览

摄取子系统按当前上游 `v0.13.0` 的逐项审计验收。主题图自动改写、知识文档的部分语义与网页 Markdown 格式仍有差异。完整表格及实测见 [开发状态台账](docs/DEVELOPMENT-STATUS.md#当前唯一目标上游资料摄取与整理等价验收)。

**定位**：默认以当前 project Vault 提供自动召回、搜索、读取和只读维护诊断；可选 personal source 仅受当前 agent 私有 allowlist 限定，并按多 Vault 约定控制搜索与读取。另附默认拒绝、须 CLI 当前 agent 私有精确 grant 的实验性 project Wiki create-only 工具，不代表通用生产写入能力。

---

## 📝 许可证

MIT

---

## 🙏 致谢

- [zosmaai/pi-llm-wiki](https://github.com/zosmaai/pi-llm-wiki) - 参考实现和最佳实践
- [Pi](https://github.com/earendil-works/pi-coding-agent) - 强大的coding agent平台
- [Obsidian](https://obsidian.md/) - 优秀的知识管理工具

---

## 📧 反馈

有问题或建议？欢迎提issue或PR！
