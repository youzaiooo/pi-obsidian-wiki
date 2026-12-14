# 资料摄取与整理

摄取适用于 Linux 上的可信项目 Vault。最新宿主验收与上游逐项对照见[开发状态台账](DEVELOPMENT-STATUS.md)。

## 从捕获到发布

1. 用 `wiki_capture` 指定一份文本、库内文件或 HTTPS URL。直接在 Pi 输入 `/wiki-capture-file <库内相对路径>` 可以流式导入长文档，无需把原文放进 Pi 的工具参数。每次捕获返回稳定来源 ID 和提取状态。`wiki_inbox {}` 按 ID 分页显示待整理记录，传 `sourceId` 和 `offset` 可按 UTF-8 字节续读提取全文。
2. 调用 `/wiki-ingest [来源 ID]` 或 `wiki_ingest`。默认选 3 份，`batchSize` 大于 5 时取 5。交互界面显示模型、服务地址和每份资料的起始位置，输入 `send N` 才会向后台模型发送。后台完成后通知用户，草稿保存在 agent 私有目录。`/wiki-ingest status` 可查看当前任务及最近报告。`/wiki-ingest cancel` 中止本会话后台任务。
3. 用 `wiki_review_ingest {"sourceId":"…","offset":0}` 查看草稿、计划发布的页面及覆盖范围。确认内容后调用 `wiki_commit_ingest`，传同一来源 ID、`offset` 和审阅返回的 `revision`。每个待创建页面在宿主输入框要求复输 `apply <修订指纹前 12 位>`。已有实体和概念通过来源页双链关联，保留原有内容。新实体和概念页含来源双链。
4. 长资料提交后按 `nextOffset` 或下一个待办的 `offset` 继续。每段单独生成摘要、引用和覆盖记录。当全部区段提交后，`sources/<id>.md` 标记 `ingested`，并链接首末两段。该页记录的是已覆盖区段进度，综合结论可以另用 `wiki_ensure_page` 的 `synthesis` 类型形成一页引用多个来源的笔记。
5. 用 `wiki_search` 和 `wiki_read` 查看。提交后更新词法索引。若索引维护失败，页面保持已提交状态，可用 `wiki_reindex` 修复。已配置并授权向量服务时，可传 `refreshEmbeddings: true`，再输入 `embed` 确认。该次向量请求只发送此次关联页的有界投影。失败可重复提交以重跑索引维护，或调用 `wiki_reindex_embeddings` 进行全库修复。

### 当前会话整理

调用 `wiki_ingest {"background":false}`，或执行 `/wiki-ingest foreground [来源 ID]`。缺少后台模型、模型授权或交互 UI 时，也会提供可操作的当前会话清单。用户明确选定来源后，用 `wiki_ingest_read` 读取清单中的 `sourceId` 和 `offset`。根据该段证据产生整理结果，用 `wiki_synthesize` 保存，参数为 `sourceId`、`offset`、`end` 和 `synthesis`。`offset` 和 `end` 取读取结果中的 `coverage.start` 和 `coverage.end`。之后沿用同一审阅与确认发布流程。还未发布任何生成页时，可用 `wiki_synthesize` 的 `revise` 传入原修订指纹保存修订版，旧稿留在 agent 私有档案。任何读入会话的正文可能被 Pi 记录并发给当前会话模型。

`synthesis` 包含 `summary`、`key_takeaways`、`entities`（`title`、`description`）和 `concepts`（`title`、`definition`）。可附 `quotes`（`text`、可选 `attribution`）和 `contradictions`。摘录必须出现在本次材料范围内。对推断和矛盾应保留证据强度，工具会校验摘录，结论是否被资料支持仍由审核者判断。每次默认最多 24,000 个 UTF-16 代码单元，避免切断字符，原件和全文始终可分段读取。单次模型输出默认 16,384 token，同时受所选模型最大输出限制。

`.pi-wiki/config.json` 可以配置以下项目。模型从 Pi 注册表选取，依次尝试单次 `model: "provider/id"`、`ingestion.taskModel`、会话模型。加密凭据由 Pi 解析。后台调用要求可显示的实际 HTTP(S) 端点，虚拟路由模型可改选具体模型或使用当前会话整理。

```json
{
  "ingestion": {
    "taskModel": {"provider":"provider-name","id":"model-id"},
    "synthesisLanguage": "zh-CN",
    "maxChars": 24000,
    "synthesisMaxTokens": 16384,
    "synthesisTimeoutMs": 120000,
    "wikilinkValidation": "warn",
    "customTypes": {"observation":"observations"},
    "topicPlacement": {"entities/station.md":"观测设备"}
  }
}
```

## 工具与命令

| 入口 | 常用参数与结果 |
| --- | --- |
| `wiki_capture` | `source` 为 `{"kind":"text","text":"…","title":"…"}`、`{"kind":"file","path":"notes/source.pdf"}` 或 `{"kind":"url","url":"https://example.org/report"}`。仅文本的 `title` 可选。 |
| `/wiki-capture-file` | 用户直接指定库内相对文件路径，完整原件留在私有包。 |
| `wiki_inbox` | `{}`、`{after}` 或 `{sourceId,offset}`。正文每段最多 16 KiB，按 `nextOffset` 继续。 |
| `wiki_ingest` / `/wiki-ingest` | 工具接收 `sourceId`、`batchSize`、`background`、`model`。也接受上游 `source_id`、`batch_size`。命令接收来源 ID，或 `foreground [来源 ID]`、`status`、`cancel`。 |
| `wiki_ingest_read` / `wiki_synthesize` | 读并按准确字节范围保存当前会话草稿。 |
| `wiki_review_ingest` / `wiki_commit_ingest` | 传 `sourceId` 和可选 `offset`。后者可选 `refreshEmbeddings`，须标准 CLI grant 和逐页确认。 |
| `wiki_ingest_topics` | `{rebuild?}`。由提交收据生成当前有效页面和 `topicPlacement` 投影。配置非空 `topicPlacement` 后提交自动刷新私有 `topic-map.md`。`rebuild: true` 可重建，未归位页单列。 |
| `wiki_ensure_page` | 旧 `{path,content,format}` 用法继续可用。`{type,title,content?,sources?}` 按标准类型或 `customTypes` 找到或新建规范页，使用独立普通页面授权。 |
| `wiki_propose` / `wiki_apply_proposal` | 旧单页多来源提案仍可创建、重开和应用。应用可用 `apply <提案 ID 前 16 位>` 确认。已有页面的提案只做基线校验和审阅。 |

## 文件格式与网络边界

| 输入 | 提取行为 |
| --- | --- |
| 粘贴、Markdown、TXT、CSV、未识别扩展名的 UTF-8 文件 | 保留有效 UTF-8。通用回退遇已识别二进制签名记录 `unsupported`。 |
| JSON、XML | JSON 逐 token 验证与排版，XML 用隔离 Expat 取文本。格式错误回退原始 UTF-8。DTD 不解析。 |
| 本地 HTML | 保留原始 UTF-8，和上游的本地 HTML 直通一致。 |
| 网页 HTML/XHTML、DOCX | 网页由隔离 HTMLParser 流式提取可阅读文本与基本 Markdown 结构，需有服务器直接返回的正文。DOCX 用隔离 Pandoc。 |
| 本地 PDF、网页 PDF | Poppler `pdftotext`。按 `application/pdf` 或经校验的 PDF 签名识别。扫描件需要 OCR。 |

解析器由 Bubblewrap 隔离，使用固定可执行文件和参数，无网络及用户目录挂载。每次转换限时 180 秒，进程地址空间 2 GiB，临时目录 64 MiB。需要 Linux 的 Bubblewrap、util-linux（`prlimit`、`flock`）、Pandoc、Poppler 和 Python 3。原件和提取正文独立落盘，文件大小没有应用层固定上限。下载与提取走流式管道。`success`、`empty`、`failed`、`unsupported` 存在 manifest 中，后面三种状态留存原件且不进入合成。下载失败返回工具错误并保留私有失败事件。重抓同一失败记录，提取成功后保留原 ID 与原失败包，读取改用成功包。

URL 获取限公网 IPv4 DNS 名称、HTTPS 默认端口，逐跳确认重定向，最多 5 跳。每跳核验解析结果、实际 peer 和 TLS，DNS、连接及响应限时 30 秒，并校验 MIME、字符编码、编码类型和长度声明。gzip、Brotli 和 deflate 的解压增长预算为 `32 MiB + 256 × 已接收的压缩字节数`。IPv6-only、需登录、仅 JavaScript 渲染、非 HTTPS 服务和任意二进制下载超出该路径。URL 参数会发给对应服务器并进入私有记录。

## 私有记录与发布授权

`<agentDir>/extension-data/pi-obsidian-wiki/ingest/<scope-hash>/` 保存来源包、待办、旧提案、整理草稿、提交收据和后台报告。`source-<id>/` 内有 `original`、`extracted.md`、`manifest.json`。HTTP 原件是解传输压缩后的文档字节。作用域包含规范化工作目录、Vault 路径及目录身份。移动目录后可保留磁盘记录，但新的作用域会使用自己的待办。SDK 显式工厂读写各自的私有资料；实际发布工具由标准 CLI 默认入口注册。库内的 Markdown 进入现有索引，私有原始资料不进入库索引。

摄取发布需要操作者在当前 agent 私有扩展数据目录配置 `ingest-write-grant.json`，文件 `0600`，agentDir 和扩展数据目录 `0700`，均由当前用户拥有。路径需要规范化并精确对应当前 `ctx.cwd` 和最近项目 Vault 根。普通 `wiki_ensure_page` 使用单独的 `write-grant.json`。

```json
{"projectRoot":"/canonical/project-directory","vaultRoot":"/canonical/vault-root"}
```

发布前复核信任、授权、排除、目录和链接边界。实体和概念优先写入，记录该段覆盖状态的来源页最后写入。若中断，可用同一草稿重试并补足缺失页。已有用户页全程保留。权限在检查点复核，与发布系统调用之间有目录移动或撤权竞态。发布结果不确定时请核对目标页与草稿。私有锁使用 Linux `flock`，进程退出自动释放。Pi 内置直接写入工具对明确的私有摄取路径有防误操作拦截，进程的 OS 权限仍由操作者配置。
