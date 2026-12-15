# 资料摄取与整理

摄取适用于 Linux 上的可信项目 Vault。工具将原件、提取正文和整理草稿保存在当前 agent 私有目录，不会把私有原始资料放进 Vault 索引。

## 从捕获到发布

1. 用 `wiki_capture` 指定文本、库内文件或 HTTPS URL；也可用 `/wiki-capture-file <库内相对路径>` 流式导入长文件。每次捕获返回稳定来源 ID 和提取状态。
2. `wiki_inbox {}` 分页查看待整理记录；传 `{sourceId, offset}` 按 UTF-8 字节续读提取全文。
3. 调用 `/wiki-ingest [来源 ID]` 或 `wiki_ingest`。默认选 3 份，`batchSize` 上限 5。后台整理会显示模型、服务地址和每个来源的起始位置，确认后发送给模型；也可用 `wiki_ingest {"background":false}` 在当前会话整理。`/wiki-ingest status` 查看任务报告，`/wiki-ingest cancel` 取消当前会话后台任务。
4. 用 `wiki_review_ingest {"sourceId":"…","offset":0}` 查看草稿、目标页面和覆盖范围。再调用 `wiki_commit_ingest` 提交同一来源和 `offset`（可带 `revision` 校验草稿未变）。
   - 新来源摘要和新的实体/概念页会直接创建。
   - 已存在的实体/概念页保留原文，在 `## 来源` 章节追加一条 `- [[sources/...]] · 摘要/定义`；重复提交会检查来源链接，不重复追加。
   - 不需要 grant 文件或逐页确认。
5. 长资料按 `nextOffset` 继续提交；全部区段完成后生成 `sources/<id>.md` 并标记 `ingested`。提交后立即刷新词法索引；失败可用 `wiki_reindex` 重试。配置向量服务时可传 `refreshEmbeddings: true`（需要向量确认）更新相关页面向量。

### 当前会话整理

调用 `wiki_ingest {"background":false}` 或执行 `/wiki-ingest foreground [来源 ID]`。缺少后台模型或可用 UI 时，会返回当前会话可处理的来源清单。用户选定来源后：

- `wiki_ingest_read` 读取 `sourceId` 和 `offset`，返回准确的字节覆盖范围。
- 根据证据生成整理结果，调用 `wiki_synthesize` 保存，参数为 `sourceId`、`offset`、`end` 和 `synthesis`。
- 之后用 `wiki_review_ingest` / `wiki_commit_ingest` 审阅并提交。

`synthesis` 包含 `summary`、`key_takeaways`、`entities`（`title`、`description`）、`concepts`（`title`、`definition`），可附带 `quotes`（逐字引用）和 `contradictions`。每次默认最多 24,000 个 UTF-16 代码单元；模型输出默认最多 16,384 token。

## 工具与命令

| 入口 | 说明 |
| --- | --- |
| `wiki_capture` | `source` 为 text、file 或 url 对象 |
| `/wiki-capture-file` | 直接指定库内相对文件路径，流式保存原件 |
| `wiki_inbox` | `{}`、`{after}` 或 `{sourceId,offset}` |
| `wiki_ingest` / `/wiki-ingest` | 触发整理；支持 `sourceId`、`batchSize`、`background`、`model` |
| `wiki_ingest_read` / `wiki_synthesize` | 当前会话读取与保存草稿 |
| `wiki_review_ingest` / `wiki_commit_ingest` | 审阅与提交发布 |
| `wiki_ingest_topics` | 查看或重建主题图 |

## 文件格式与提取

| 输入 | 提取行为 |
| --- | --- |
| 文本、Markdown、TXT、CSV、未知扩展名的 UTF-8 文件 | 保留有效 UTF-8；识别到二进制签名记为 unsupported |
| JSON、XML | JSON 验证并格式化；XML 用隔离 Expat 提取文本；格式错误回退原文 |
| 本地 HTML | 保留原始 UTF-8 |
| 网页 HTML/XHTML、DOCX | 隔离 HTMLParser 提取可读文本和基本 Markdown；DOCX 用隔离 Pandoc |
| PDF（本地或网页） | Poppler `pdftotext`，扫描件需要 OCR |

解析器由 Bubblewrap 隔离，使用固定可执行文件和参数，无网络及用户目录挂载。需要 Linux 的 Bubblewrap、util-linux（`prlimit`、`flock`）、Pandoc、Poppler 和 Python 3。原件与提取正文独立保存，状态记录在 `manifest.json`。

URL 获取限公网 IPv4 DNS 名称、HTTPS 默认端口、最多 5 跳重定向；校验解析结果、peer、TLS、MIME、编码和解压膨胀。IPv6-only、登录页、仅 JavaScript 渲染页面和非 HTTPS 地址不支持。

## 私有记录与写入边界

`<agentDir>/extension-data/pi-obsidian-wiki/ingest/<scope-hash>/` 保存来源包、待办、整理草稿、提交收据和后台报告。`source-<id>/` 包含 `original`、`extracted.md`、`manifest.json`。

提交使用与 `wiki_write` 相同的写入实现：只允许当前 Vault 内的 Markdown 路径，拒绝越界路径和符号链接；更新已有页面前自动备份到 `<vault>/.pi-wiki/backups/`。`wiki_commit_ingest` 不需要额外授权文件，失败或中断后可用同一草稿重试。
