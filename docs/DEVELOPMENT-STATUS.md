# 开发状态

当前代码处于可用的本地 Wiki 扩展状态，面向 Linux + Pi + Node.js 22.19+。

## 已实现

- **只读检索**：`before_agent_start` 自动召回、`wiki_search`、`wiki_read`；本地词法索引和可选向量检索。
- **写入**：`wiki_write` 支持新建、整页替换、追加和按章节插入；修改前自动备份到 `.pi-wiki/backups/`，写入后刷新索引。路径限制在 Vault 内，拒绝符号链接和排除目录。
- **规范页**：`wiki_ensure_page` 按类型和标题创建规范页，支持 frontmatter、模板和双链校验；只新建不覆盖。
- **摄取**：文本/文件/HTTPS 捕获、格式提取、后台或当前会话整理、审阅和提交；提交会创建新页面并更新已存在的实体/概念页。
- **多 agent**：所有索引和私有摄取记录位于各 agent 的 `agentDir` 下；优先使用 `<agentDir>/extension-data/pi-obsidian-wiki/default-vault.json` 固定默认 Vault，否则从当前目录 `.pi-wiki/` 标记发现；可选 personal 来源见 `MULTI-VAULT.md`。
- **维护与诊断**：`wiki_status`、`wiki_lint`、`wiki_reindex`、`wiki_reindex_embeddings`、`wiki_event_report`。

## 明确不提供

- 删除、改名或整库覆盖；
- 没有真实模型的自动质量评估；
- QMD、持续监控或自动采集会话；
- 自动语义召回（自动召回只使用本地词法检索）。

## 验证命令

```sh
npm test
npm run test:pi -- /path/to/node_modules/@earendil-works/pi-coding-agent
npm run test:regression
```

`npm test` 覆盖 TypeScript 配置测试和 MJS 单元/集成测试；`test:pi` 使用真实 Pi 工具链和假模型；`test:regression` 使用 `test/fixtures/` 下的只读夹具。
