# pi-obsidian-wiki

Pi扩展：为Pi Coding Agent提供Obsidian wiki知识库的索引与检索能力。

## 特性

- 🔍 **全文本检索**：中文2-gram + 拉丁词整词分词，召回率100%
- ⚡ **快速索引**：100个文件冷启动40ms，增量更新4ms
- 🔗 **双链图谱**：自动构建页面间的引用关系
- 🎯 **字段加权**：title、tags、content分别加权，提高相关性
- 📦 **零依赖索引**：JSON格式索引，无需SQLite
- 🔒 **路径安全**：防止路径穿越，索引与vault分离
- 🚫 **只读模式**：不修改原始笔记，可随时卸载

## 快速开始

### 1. 安装

```bash
# 克隆仓库
git clone <repo-url> pi-obsidian-wiki
cd pi-obsidian-wiki

# 切换到v2分支
git checkout v2
```

### 2. 配置环境变量

```bash
# 设置WIKI_HOME环境变量（指向你的Obsidian vault）
./scripts/setup-wiki-env.sh "/home/your-username/wiki/your-vault"

# 重启Pi Web服务
sudo systemctl restart pi-web
```

环境变量会通过systemd drop-in注入到Pi Web进程：
- 配置文件：`/etc/systemd/system/pi-web.service.d/wiki.conf`
- 变更后需要：`sudo systemctl daemon-reload && sudo systemctl restart pi-web`

### 3. 构建索引

首次使用时，索引会自动构建。你也可以手动构建：

```javascript
import { buildAndSaveIndex } from './src/index/builder.mjs';

// 构建ops-wiki索引
buildAndSaveIndex('/home/hermes/wiki/ops-wiki');
```

索引位置：`~/.cache/pi-obsidian-wiki/<vault-hash>/index.json`

## 使用

### wiki_search

搜索知识库：

```
wiki_search({
  query: "mihomo dns配置",
  limit: 10
})
```

返回结果包含：
- 标题、路径、摘要
- 标签、来源
- 入链/出链数量
- 得分排序

### wiki_read

读取完整页面内容：

```
wiki_read({
  path: "concepts/mihomo-dns.md",
  maxBytes: 50000
})
```

## 架构

```
src/
├── index/            # 索引层
│   ├── parser.mjs    # Markdown解析（frontmatter、标题、双链）
│   ├── storage.mjs   # 索引存储（JSON + 原子写入）
│   └── builder.mjs   # 索引构建（遍历、增量、图谱）
├── search/           # 检索层
│   ├── tokenizer.mjs # 分词（2-gram + 拉丁词）
│   ├── scorer.mjs    # 打分（TF-IDF + 字段加权）
│   └── recall.mjs    # 召回（查询→结果）
├── tools/            # 工具层
│   ├── wiki-search.mjs
│   └── wiki-read.mjs
└── index.ts          # Pi扩展入口
```

### 索引格式

```json
{
  "version": 1,
  "vault": "/path/to/vault",
  "builtAt": "2026-11-17T...",
  "files": {
    "path/to/page.md": {
      "title": "Page Title",
      "tags": ["tag1", "tag2"],
      "excerpt": "...",
      "linksOut": ["other-page"],
      "sources": ["SRC-001"]
    }
  },
  "graph": {
    "inbound": {
      "page.md": ["referring-page1.md"]
    }
  }
}
```

## 性能指标

基于100个文件的实测（ops-wiki）：

| 指标 | 实际 | 目标 | 状态 |
|---|---|---|---|
| 冷启动构建 | 40ms | <60s | ✅ |
| 增量更新 | 4ms | <300ms | ✅ |
| 查询响应 | <100ms | <300ms (p95) | ✅ |
| 召回率@10 | 100% | ≥93.3% | ✅ |

推算2,500页：约1秒（线性）

## 开发与测试

### 运行测试

```bash
# 生成测试fixtures
./scripts/setup-fixtures.sh

# 单元测试
node test/parser.test.mjs
node test/storage.test.mjs

# 集成测试
node test/builder.test.mjs

# 回归测试
node test/regression-phase1.test.mjs
```

### 开发流程

1. **阶段0**：建立基线（93.3%召回率）
2. **阶段1**：索引+检索（100%召回率）✅
3. **阶段2**：双链与读取
4. **阶段3**：健康报告
5. **阶段4+**：写入门槛与采集

## 约束与限制

- **只读模式**：v1不修改wiki内容
- **不改造笔记**：兼容标准Obsidian Markdown
- **索引分离**：索引在`~/.cache/`，库内只有`.pi-wiki/config.json`（可选）
- **环境隔离**：每个Agent有独立的WIKI_HOME

## 故障排查

### 问题：工具提示"WIKI_HOME未设置"

**解决**：
1. 检查环境变量：`echo $WIKI_HOME`（在Pi会话中无效，需要检查systemd）
2. 检查drop-in配置：`cat /etc/systemd/system/pi-web.service.d/wiki.conf`
3. 重新运行设置脚本：`./scripts/setup-wiki-env.sh "/path/to/vault"`
4. 重启服务：`sudo systemctl daemon-reload && sudo systemctl restart pi-web`

### 问题：索引损坏

**解决**：
```bash
# 删除索引，下次查询时自动重建
rm -rf ~/.cache/pi-obsidian-wiki/<vault-hash>/
```

### 问题：召回率低

**解决**：
1. 检查查询词是否过于专业/罕见
2. 查看索引覆盖的文件数：`wiki_search({query: ""})`会显示总文件数
3. 尝试不同的查询词（同义词、简化词）

## 许可证

MIT

## 致谢

- 检索算法灵感来自[@zosmaai/pi-llm-wiki](https://github.com/zosmaai/pi-llm-wiki)
- 实际实现基于阶段0基线测试的简化版本，召回率100%
