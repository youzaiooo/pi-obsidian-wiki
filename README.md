# pi-obsidian-wiki

Pi 的 Obsidian 知识库扩展：在现有 Obsidian Vault 目录结构上提供自动召回、搜索、读取、写入和资料摄取。

默认操作当前工作目录所属的 project Vault（向上查找 `.pi-wiki/` 标记）；多 agent 各自使用自己的 `agentDir` 存放索引和摄取数据。可选 personal Vault 仅受当前 agent 私有 allowlist 限定，见[多 Vault 约定](docs/MULTI-VAULT.md)。

## 快速开始

需要 Linux、Pi 和 Node.js 22.19+。

```sh
cd /path/to/obsidian-vault
mkdir -p .pi-wiki
pi --approve -e /path/to/pi-obsidian-wiki/src/index.ts
```

也可以把扩展装进 Pi 或通过 `createWikiExtension({ agentDir })` SDK 工厂加载。项目需要被 Pi 信任。配置文件为 `.pi-wiki/config.json`（可选）：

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
  },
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

## 固定默认 Vault（按 agent）

默认从 Pi 会话的当前工作目录向上查找 `.pi-wiki/`。也可以为某个 agent 固定一个默认 Vault，不再依赖启动目录：

`<agentDir>/extension-data/pi-obsidian-wiki/default-vault.json`（权限 `0600`）：

```json
{"root":"/absolute/canonical/vault"}
```

该 agent 的 `wiki_*` 工具和自动召回都会使用这个 Vault；文件不存在时才回退到当前目录检测。个人 Vault allowlist（`personal-vault.json`）仍然只在没有固定默认 Vault 的项目 Vault 场景下使用。

## 工具

| 工具 | 用途 |
| --- | --- |
| `wiki_search` | 搜索当前 Wiki，支持 `project` / `personal` / `all` 来源 |
| `wiki_read` | 按库内 Markdown 相对路径读取页面，默认最多 50,000 字节 |
| `wiki_write` | 新建或修改页面。`upsert`（默认）新建或覆盖更新，`create` 仅新建，`append` 末尾追加，`section` 在指定标题下插入。修改前自动备份旧版到 `.pi-wiki/backups/`，写入后刷新索引，不需要额外授权或确认 |
| `wiki_ensure_page` | 用 `{path,content,format}` 新建单页，或用 `{type,title,content?,sources?}` 按类型/标题查找或创建规范页。只新建、不覆盖已有页；修改已有页用 `wiki_write` |
| `wiki_status` / `wiki_lint` | 只读查看索引状态、检查双链、别名和页面关系 |
| `wiki_reindex` | 显式重建当前库的 agent 私有词法索引 |
| `wiki_reindex_embeddings` | 配置了兼容向量服务时回填页面向量 |
| `wiki_event_report` | 处理调用者提供的离线事件包（轨迹预览、统计、复盘草稿） |
| `wiki_capture` / `wiki_inbox` | 捕获文本、库内文件或 HTTPS URL 到 agent 私有来源包，并分段读取全文 |
| `wiki_ingest` / `/wiki-ingest` | 选择待整理来源，后台模型或当前会话生成结构化草稿 |
| `wiki_ingest_read` / `wiki_synthesize` | 当前会话读取来源区段并保存整理草稿 |
| `wiki_review_ingest` / `wiki_commit_ingest` | 审阅并提交草稿：新建来源摘要页，创建或更新实体/概念页 |
| `wiki_ingest_topics` | 查看或重建摄取主题图 |

`/wiki-capture-file <库内相对路径>` 可直接流式捕获长文件。

### 写入行为

- `wiki_write` 自动创建缺失的父目录、备份被修改的旧页面，并原子替换目标文件。
- 目标必须是当前 Vault 内的 `.md` 相对路径；拒绝越界路径、符号链接、隐藏/排除目录和嵌套 Vault。
- `wiki_commit_ingest` 不再需要 `write-grant.json` 或逐页确认。已有实体/概念页保留原文，在 `## 来源` 章节追加 `- [[sources/...]] · 新摘要`；重复提交会识别来源链接并跳过重复追加。
- 不提供删除、改名或整库覆盖。

## 自动召回与索引

- `before_agent_start` 会按用户提问搜索并注入相关页面摘要；大库（页面数超过 `recall.linksFirstThreshold`）使用紧凑模式。
- 索引缓存在当前 agent 的 `<agentDir>/extension-data/pi-obsidian-wiki/index/<vault-hash>/index.json`，默认 `agentDir` 为 `~/.pi/agent`，可用 `PI_CODING_AGENT_DIR` 为不同 agent 隔离。
- 每次搜索检查页面路径和文件元数据，只重新解析变化的页面。
- `index.autoRebuild=false` 时快照缺失或失效会报错，可调用 `wiki_reindex` 手动重建。

## 资料摄取

用 `wiki_capture` 或 `/wiki-capture-file` 导入资料，再调用 `/wiki-ingest` 或 `wiki_ingest`：

1. 捕获的资料保存在 agent 私有目录 `<agentDir>/extension-data/pi-obsidian-wiki/ingest/<scope-hash>/`。
2. 后台模型整理需要可见的模型和服务端点确认；也可以用 `wiki_ingest {"background":false}` 在当前会话手工整理。
3. 用 `wiki_review_ingest` 查看草稿，再用 `wiki_commit_ingest` 提交。提交会创建来源摘要和新的实体/概念页，并把新来源追加到已有实体/概念页。
4. 提交后自动刷新词法索引。长资料按区段提交，全部完成后生成 `sources/<id>.md` 完成页。

格式支持、隔离解析器、URL 限制和私有数据结构见[资料摄取与整理](docs/INGESTION.md)。

## 可选向量检索

默认只用本地词法检索。启用时在 `.pi-wiki/config.json` 配置 `semantic`，并由启动环境明确授权当前 Vault 和兼容 OpenAI embeddings 的端点：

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

```sh
export PI_WIKI_EMBEDDINGS_VAULT="$(pwd -P)"
export PI_WIKI_EMBEDDINGS_BASE_URL="http://127.0.0.1:11434/v1"
pi --approve -e /path/to/pi-obsidian-wiki/src/index.ts
```

- 远程端点须为 HTTPS；HTTP 只允许回环地址；不跟随重定向。
- 向量回填需显式调用 `wiki_reindex_embeddings`，TUI 中需输入确认，无 UI 时需设置 `PI_WIKI_EMBEDDINGS_REINDEX_VAULT`。
- 自动召回始终只使用本地词法检索；显式 `wiki_search` 才会发送查询向量。
- 向量按 agent 和 Vault 隔离，存放在词法索引同目录的 `embeddings.json`。

## 测试

```sh
npm test
npm run test:pi -- /path/to/node_modules/@earendil-works/pi-coding-agent
npm run test:regression
```

`npm test` 全部使用合成数据。`test:pi` 在临时 agentDir 和合成 Vault 中通过真实 Pi 工具链运行；`test:regression` 使用 `test/fixtures/` 下的只读夹具。

## 许可

MIT。参考实现：[zosmaai/pi-llm-wiki](https://github.com/zosmaai/pi-llm-wiki)。
