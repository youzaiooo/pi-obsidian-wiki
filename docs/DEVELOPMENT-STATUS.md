# 开发状态台账

**基准提交**：`c23105d`。本文是唯一当前开发状态台账；阶段验收与 README 记录具体行为契约，不另建状态副本。**当前摄取验收基线**：Pi `@earendil-works/pi-coding-agent@1.8.0`，Linux。此前阶段记录中的 Pi 1.6.0 是历史基线；Phase 1 只读词法召回/搜索/读取，Phase 2 可选显式语义查询与经授权回填，Phase 3 单库只读诊断与显式词法维护，另有 personal 来源的 agent 私有、项目配对 allowlist 只读路径。详见 [Phase 1](STAGE-1-ACCEPTANCE.md)、[Phase 2](STAGE-2-ACCEPTANCE.md)、[Phase 3](STAGE-3-ACCEPTANCE.md)、[多 Vault 约定](MULTI-VAULT.md)及 [README](../README.md)。原验收证据不等同真实笔记/服务/模型试验。

## 当前唯一目标：上游资料摄取与整理等价验收

AEG v1，项目 `v2` / `c23105d`。上轮以 `bc7b2ce674d521c9a0fcdd4099c530008e2f2337` 审计，之后再次核实当前 `main`、最新 npm `0.13.0` 及 Git tag `v0.13.0`。源码基线为 `296e1166f39cbf54c61a714f9a9c0758b6fd3421`。捕获、提取与写入 guardrails 的参考文件未变，`ingest-worker.ts`、`runtime.ts`、`tools.ts` 和元数据新增了持久报告和可选主题图同步。仍采用本地 `.pi-wiki` 和现有 Vault。CLI 和 SDK 私有路径分开验收。项目保留进入本轮的工作树，未暂存或提交。 [当前上游](https://github.com/zosmaai/pi-llm-wiki/tree/296e1166f39cbf54c61a714f9a9c0758b6fd3421)

| ID | 上游可观察能力 | 本地实现、证据与差异 | 状态 |
| --- | --- | --- | --- |
| A1 | URL、文件、粘贴 → 稳定来源、manifest、原件、提取文本和待整理记录 | `src/ingest.mjs`、`ingest-store.mjs` 的私有来源包及 `wiki_inbox` 对应 raw 和 skeleton。保留旧 ID，失败和空内容独立标记。下载失败返回工具错误并保留私有失败事件。原件相同的失败重试留下旧包。`test/ingest.test.mjs`、Pi 宿主摄取用例。 | 已对齐 |
| A2 | PDF/DOCX、MD/TXT、HTML、JSON/XML、通用文本回退及二进制识别；网页 PDF 和 HTML | `ingest-{url,extract,structured}.mjs` 运行隔离 Poppler/Pandoc/HTMLParser/Expat。JSON/XML 有结构转换与原文回退。本地 HTML 直通。HTTPS MIME、签名、编码、逐跳确认、连接验证及解压膨胀控制已实测。本地网页保留基本 Markdown 标题、列表、强调、简单表格与正文，复杂表格布局及富媒体与上游有差距。IPv6-only、HTTP 与非 UTF-8 网页在本地会拒绝。 | 部分对齐 |
| A3 | 长原件与提取全文可追溯 | 文件/HTTPS 流式，`/wiki-capture-file` 可绕过工具参数。文本工具参数仍受宿主可用上下文/内存约束。测试 33、40 MiB 本地文件、逾 9 MiB HTML、10 MiB PDF、gzip/Brotli 和超过 3 MiB 的长粘贴。PDF 包含 10 MiB 原件和另一个 2,401 页夹具，其提取正文逾 9 MiB 并能读到末页哨兵。文件转换受隔离进程资源限制。 | 已对齐 |
| B1 | 默认 3、最多 5、单来源/批次、可用当前会话 | `wiki_ingest` 接受 camelCase 和上游 `source_id`/`batch_size`。缺模型或 `background:false` 可用 `wiki_ingest_read`/`wiki_synthesize`。已提交的段按收据去重。实际 Pi 工具链验证默认、上限、单源及无可用模型。 | 已对齐 |
| B2 | 模型覆盖→配置→会话模型、后台返回、报告及失败降级 | `tools/wiki-ingest.ts` 用 Pi 的 provider registry 解析和明确确认的实际模型。`/wiki-ingest status` 读取 agent 私有持久报告，`cancel` 中止任务，关闭有界等待。Pi 假模型覆盖选择优先级、并发、无输出、错误、取消、超时、重试和宿主 reload 中断，已提交草稿在重载后可读。虚拟路由走当前会话或可见实际模型。 | 已对齐 |
| B3 | 结构化摘要、要点、实体、概念、引用、矛盾；24,000 字符和语言配置 | `ingest-batch.mjs` 校验契约与逐字引文，流式完整散列，存储真实 UTF-8 范围。默认 24,000 UTF-16 代码单元和至多 16,384 输出 token；剩余资料可继续，所有段成功提交后创建来源完成页。语言控制用于合成，模板标题仍是中文。忠实度经假输出契约验证，未使用真实模型评估。后台外发以确认过的来源区段为限；如要与其他 Wiki 页面比较矛盾，可在当前会话显式搜索及读取后整理。 | 已对齐 |
| C1 | 确定性来源、实体与概念提交、保留已有内容、引用与冲突处理 | `ingest-batch.mjs` 和 `ensure-page.mjs` 先关联页再来源状态页。排他发布、跨进程 `flock`、逐段收据及同稿恢复。摘要和新页互链，已有页依赖 Obsidian 反链。真实宿主验证检索；`test/ingest-batch.test.mjs` 验引用、部分落盘、并发、恢复和冲突。现有来源用户页冲突时保留原页并拒绝覆盖。 | 已对齐 |
| C2 | 按类型/标题 ensure，合成页、分析页、自定义类型、frontmatter 与链接校验 | `tools/wiki-ensure-page.ts` 保留原 path 模式，新增按类型的规范名和模板。宿主验证自定义类型、保留已有字节、保留非保留 YAML 字段和严格模式拦截。复用 Pi 的 YAML 解析。双链识别规范路径、相对路径、文件名与别名，避开代码及注释。真实宿主测试严格模式、结构化诊断和别名规范化。上游完整知识文档投影仍有差距。 | 部分对齐 |
| C3 | 写入记录、刷新可检索元数据、维护触及页的向量 | 私有提交收据、词法快照、对目标页的可选增量向量。用 `refreshEmbeddings` 和单独确认触发。假服务确认排除无关页面，向量失败不回滚页面。词法和向量可独立重建。 | 已对齐 |
| C4 | 已配置主题图在摄取后列出新页，手写图追加或 map-plan 重建 | `wiki_ingest_topics` 按收据生成归位视图，配置归位后每次提交原子刷新 agent 私有 `topic-map.md`，失败可重建。实际宿主测试通过。已有手写主题图保持原文，上游 `meta/map-plan.json` 由本地 `ingestion.topicPlacement` 映射。 | 部分对齐 |
| D1 | 命令、通知、后台报告、原件/元数据 guardrails | `/wiki-ingest`、`/wiki-capture-file`、前台/后台及私有记录防误写。真实宿主断言命令与报告，PTY 验证应用确认。旧提案和 SDK 边界回归通过。Pi 内置 `write`/`edit` 明确私有路径被拦截，通用 OS/shell 保持原权限。 | 已对齐 |
| E1 | 完整 OKF/QMD、其他宿主打包、轨迹蒸馏、持续监控/发现 | 摄取数据保留在现有布局。 | 明确不属于本次范围 |

决定：后台模型单独确认后只保存私有结构化稿。实际发布沿用独立 `ingest-write-grant.json` 和逐页确认；新目录在真实确认后创建。受控 HTTPS 以 fake transport 验证。授权差异、解析器资源预算和当前操作用法见 [资料摄取与整理](INGESTION.md)。主 Agent 自检，独立审查 0/1。

**已验证检查点。** Linux / Node 26.8.1 / Pi 1.8.0。`npm test` 通过 36 项 TypeScript 和 52 项 MJS。`npm run test:pi` 通过 14 项，使用独立临时 agentDir、合成 Vault、假 HTTPS/DNS 和假模型。`npm run test:tui-confirmation` 通过真实 PTY 普通页面、单页提案、后台模型确认、批量发布、空输入拒绝和 headless 检查。全仓 TypeScript 5.9.3 对照 Pi 1.8.0 声明检查通过，事件报告旧类型诊断一并修复。在只读夹具的临时副本运行 `npm run test:regression`，30/30 查询命中。`git diff --check` 通过。一轮并行验收的 `npm test` 在大文档转换之后未于 57 秒内退出。转换器收尾随后改为显式关闭子进程，并加入六个并发取消。最终并行验收与单独重跑均通过。

**当前状态为部分对齐（active）。** A2、C2 和 C4 保留差异。上游主题图会改写原有 Markdown 或从 `map-plan.json` 重建。本地自动更新扩展私有投影。完整的 HTML Markdown 表格/富媒体、知识文档及手写主题图同步未列为通过。真实站点、模型质量、IPv6-only、浏览器渲染的来源及断电恢复未验收。下一检查点是验收复杂 HTML 的安全结构转换和规范页链接诊断，并补上手写主题图的确认式修改与冲突恢复。

## 既有检查点：网页、文档与长资料摄取（历史验收）

Pi 1.6.0 / Linux。参照上游 `pi-llm-wiki@bc7b2ce` 将原件、`extracted.md` 和来源元数据分别落盘。下载、解压、文件复制和提取采用流式处理，摄取无固定字节或记录数量上限。来源包位于 agent 私有目录，`wiki_inbox` 每段返回最多 16 KiB，按 UTF-8 字节偏移续读。旧来源和草稿仍按原 ID 读取。限定库内文件和确认过的公网 HTTPS 地址。Pandoc 和 Poppler 在隔离进程中转换已捕获的字节。标准 CLI 经独立 grant 和逐次确认应用单页新建提案。SDK 工厂支持捕获、待办和提案。详见 [摄取用法](INGESTION.md)。

**已验证检查点。** 在 Bubblewrap 禁网环境内挂载只读的仓库代码和 Pi 1.6.0 包，使用合成来源和内存假模型。`npm test` 36 项 TS 和 43 项 MJS 通过，含 9 项摄取测试。覆盖超过 33 MiB 的本地来源、9 MiB 响应与解压结果、超过 200 份来源、旧 ID、证据跨读取块和正文校验。实际 Pandoc 和 `pdftotext` 转换了 HTML、DOCX 和文字型 PDF。`npm run test:pi` 12 项通过，覆盖超过旧上限的粘贴和文档、读取并引用 3 MiB 之后的正文、确认后创建和检索。`npm run test:tui-confirmation` 确认与拒绝用例通过。摄取入口 TypeScript 和差异空白检查通过。上一次全仓 TypeScript 5.9.3 输出为既有事件报告文件的三项 `TS7031`。URL 使用响应替身，真实站点和真实模型未实测。

**剩余范围。** 独立审查 0/1，主 Agent 完成复核。现有页面的提案用于基线检查和审阅，更新发布参见 #7。扫描版 PDF OCR、依赖 JavaScript 的网页和重定向仍超出支持范围。当前切片关闭。

## 默认只读交付（done）

**AEG 状态版本 1。** 从 Phase 1 的 Pi 1.6.0 只读验收检查点继续。验收目标是在可信项目中，用户提问时能收到相关笔记摘要，按需调用 `wiki_search` 查找笔记，再用 `wiki_read` 按相对路径读取原文。保留 `v2` 分支 `c23105d` 上进入本轮时的未提交工作。

合成笔记复现了两个缺陷。BOM 和 CRLF 使词法索引漏掉标题及标签，数组 `title` 会导致全库词法评分报错。索引解析统一处理 BOM 和 CRLF，标题只接受非空字符串，否则走已有的 Markdown 标题或文件名回退。`wiki_read` 继续返回原文。词法快照升级到 v3，默认在下次检索时重建。`index.autoRebuild=false` 继续由调用者显式执行 `wiki_reindex`。笔记和 Vault 配置保持原样。

**已验证检查点。** Linux 与 Node 26.8.1，Bubblewrap 禁网，独立 HOME、临时目录和 agentDir，合成笔记与内存假模型。`test/pi-host.mjs` 的新用例修复前失败、修复后通过。定向宿主用例 4 项通过，覆盖旧快照刷新、实际模型请求中的召回摘要、按标签搜索、数组标题降级、原文 BOM/CRLF 保留、路径和 UTF-8 截断边界、手动重建及自动召回只走词法。受影响的 MJS 测试 25 项通过（builder、parser、storage、reindex、embeddings、wiki-diagnostics、multi-vault-host），召回、搜索和读取的 TypeScript 依赖入口检查通过。继承其它已有验收证据，本轮未运行历史夹具回归或真实模型。

本轮无阻塞。审查由主 Agent 完成，独立审查 0/1 轮。全仓 TypeScript 检查有一项既有错误，已在还原本轮源码改动的隔离副本复现，留在下方 backlog。默认检索仍为本地词法，覆盖索引里已有的标题、标签和摘要。自动语义、后台索引及生产写入均不在本轮范围。无活动下一步。

## 既有开发切片：#8 显式离线事件报告

`wiki_event_report` 通过默认 CLI 注册，也通过 `createWikiExtension({ agentDir })` SDK 注册；三个模式共用版本为数字 `1`、有序且最多 100 条的调用者事件包。结果枚举为 `success`/`error`/`cancelled`/`skipped`，操作白名单、可选毫秒耗时、严格参数拒绝、轨迹预览、逐操作/逐结果计数与 Markdown 复盘均见 [README 用法](../README.md#显式离线事件报告)。该切片仅由调用者提供数据驱动，不读文件/Vault/Pi 会话或日志，不自动采集、不调用模型、不联网、不写文件或回写 Wiki。报告不证明事件真实发生过。**离线只描述工具自身**：Pi 可保存工具参数和结果到会话，并按正常流程向模型提供；不对宿主留痕作保证。

合成验收已通过。`node test/pi-host.mjs <Pi 1.6.0 包目录>` 的 10 项测试均通过，覆盖默认 CLI 入口和显式 SDK 工厂，以及三种报告模式、格式拒绝和报告处理期间的 I/O 检查。`npm test` 的 TypeScript 36 项和 MJS 34 项均通过。

## 既有开发切片：语义自动召回逐次确认（BLOCKED，未实现）

本次恢复检查没有发现可续接的实现。曾残留的 `recallLexically(... authorizeSemantic?)` 与 embedding search 通用授权回调没有接入确认 UI，现已移除，避免留下无可见确认的语义发送入口；默认配置仍无确认式自动语义召回选项，自动召回保持纯词法。Pi 1.6.0 的真实 CLI PTY 确认测试（`npm run test:tui-confirmation -- <Pi 1.6.0 包目录>`）验证的是现有页面创建确认与 headless 拒绝，不是语义确认。尚未验证真实语义确认页面中精确 payload、端点、模型逐行完整可见、尺寸不足及 resize 后拒绝，也未实现向量条件复核/发送闭环。因此本切片 **BLOCKED，未交付**；本次 `npm test` 和 10 项 `npm run test:pi` 只证明现有基线，不证明新能力。阶段验收引用应指向本文当前 #4 状态及本批记录，不指向历史 Phase 4 规划。

## 已知问题与重新推进条件

| 原问题 | 当前事实 | 可重新推进的条件 |
| --- | --- | --- |
| #4 自动语义召回 | Pi 1.6.0 公开扩展 API 缺少用户输入来源到最终 provider 请求的可靠绑定、与单次请求关联的取消边界及防止临时上下文被预热重放的契约。当前自动召回只走词法，显式 `wiki_search` 可使用向量融合。确认式 TUI 切片也未实现：未证明准确 payload/端点/模型完整可见，未证明尺寸不足与 resize 会 fail closed，未完成授权等待后的作用域/向量复核和发送闭环。残留语义授权回调已清除。 | 自动能力保持 BLOCKED；不配置确认开关、不开放自动语义发送、不宣称 TUI 确认已交付。重新推进须先实现并以实际 Pi 1.6.0 PTY 验证完整请求可见、默认/Enter/Escape 拒绝、仅明确 Y 接受、短窗及 resize 拒绝，并验证信任/root/provider/选项/向量快照变更均不发送。全自动模式另须等待宿主提供来源/最终 provider 请求绑定、取消和重放契约。 |
| #5 外发范围待授权 | 信任项目不等于授权外发。向量回填须显式端点、当前库授权及对应 Pi 确认/无 UI 进程授权；页面投影和查询词确会发送。假 provider 仅验证本地协议。 | 产品负责人批准具体数据字段、Vault、目的端点、操作触发和确认方式；再以受控假 provider 验证字段边界。未授权前不以测试连通或配置存在替代用户授权。 |
| #7 生产写入、条件更新与恢复未授权 | 现有 `wiki_ensure_page` 只是 Linux 标准 CLI 下默认拒绝、精确私有 grant + 项目信任 + 每次 UI 确认的实验性 create-only；不适用于任意 SDK。不具备 CAS/更新、通用恢复或安全沙箱。确认点之间撤权、发布 syscall 前后的目录移动有竞态；`publication-uncertain` 必须保留已发布目标。 | 单独产品授权先明确可写入口、目标、覆盖/条件更新语义、竞争者行为、撤权竞态、故障/崩溃恢复与可接受的不可恢复窗口；其后才能另做实现评审、宿主对抗测试和恢复验收。仅新增创建测试不足以批准生产写入。资料摄取 MVP 另有明确 grant 的排他新建，已有页仍停在审阅提案与基线检查。 |
| #8 剩余差距 | 本次交付的是手动提供事件包的三个离线模式，不含 QMD、不持续 watch、不自动采集 trajectories、不写回复盘草稿。 | QMD 需独立依赖/范围/数据外发授权与可重复离线验证方案；watch 需明确取消、资源上限、生命周期与关闭契约；自动采集需明确可采字段/隐私范围和可靠宿主挂接点；草稿写回需独立授权、目标隔离、条件更新/冲突及恢复契约。任一条件未具备不推进相应能力。 |
| 离线事件报告静态检查 | 已修复 `registerTool` 多种报告结果的类型推断 `TS2322`。 | 全仓 `tsc` 与事件报告宿主用例通过。 |
| #6 Phase 2.4 生命周期评估 | 词法与向量维护继续按需执行。摄取有经用户确认的后台合成，以及取消和有界关闭。 | 常驻监控或隐式预热有独立需求时重新评估。 |

## 台账规则

只有本文件记录当前问题、决议及恢复条件。README 与阶段验收为产品用法/测试契约，须关联此台账，不重复建立状态报告。历史材料的未决事项和路线图不覆盖本台账。
