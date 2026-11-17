# pi-obsidian-wiki 开发方案 v3

**版本**：3.0  
**日期**：2026-11-17  
**状态**：Active（已完成深度学习，重新制定方案）

---

## 变更摘要（v2 → v3）

**重大方向调整**：
- 从"工具驱动"架构改为"自动注入+工具辅助"架构
- 新增before_agent_start hook（核心价值）
- 对齐zosmaai/pi-llm-wiki的production-ready水平
- 保留v2已完成的底层实现（索引层、检索层）

---

## 一、项目定位

### 1.1 核心价值

**主要价值：自动知识注入**
- 用户提问时，**自动**搜索相关页面并注入context
- LLM无需记得调用工具，相关知识已在眼前
- 透明、高效、用户无感知

**次要价值：工具辅助**
- 自动注入不够时，LLM可调用wiki_read获取完整内容
- 支持显式搜索（wiki_search）

### 1.2 与zosmaai/pi-llm-wiki的对比

**对齐目标**：
- ✅ 自动召回（before_agent_start hook）
- ✅ Vault自动检测（ctx.cwd）
- ✅ Context优化（links-first mode）
- ✅ 优雅降级（多层fallback）
- ✅ 状态反馈（ctx.ui）
- ✅ 配置管理
- ⏸️ Semantic search（phase 2，可选）
- ⏸️ Multi-vault（phase 3，可选）

**不实现的功能**（简化）：
- ❌ 4层vault架构（raw/meta/knowledge/pub）- 只支持标准Obsidian vault
- ❌ Auto-capture、Observe、Retro等高级功能
- ❌ QMD支持
- ❌ Agent trajectories
- ❌ Skill distillation

**定位**：production-ready但功能聚焦的Obsidian wiki扩展

---

## 二、技术架构

### 2.1 整体架构

```
┌─────────────────────────────────────────────────┐
│          Pi Coding Agent (Host)                 │
├─────────────────────────────────────────────────┤
│                                                 │
│  ┌────────────────────────────────────────┐   │
│  │   pi-obsidian-wiki Extension           │   │
│  │                                          │   │
│  │  ┌──────────────────────────────────┐  │   │
│  │  │  Lifecycle Hooks                 │  │   │
│  │  │  • session_start: 初始化         │  │   │
│  │  │  • before_agent_start: 自动召回  │◄─┼───┼─ 核心价值
│  │  └──────────────────────────────────┘  │   │
│  │                                          │   │
│  │  ┌──────────────────────────────────┐  │   │
│  │  │  Tools (辅助)                     │  │   │
│  │  │  • wiki_search: 显式搜索         │  │   │
│  │  │  • wiki_read: 读取完整页面       │  │   │
│  │  └──────────────────────────────────┘  │   │
│  │                                          │   │
│  │  ┌──────────────────────────────────┐  │   │
│  │  │  Core Modules                    │  │   │
│  │  │  ┌──────────┐  ┌──────────┐     │  │   │
│  │  │  │  Index   │  │  Search  │     │  │   │
│  │  │  │  • parser│  │  • token │     │  │   │
│  │  │  │  • storage  │  • scorer│     │  │   │
│  │  │  │  • builder  │  • recall│     │  │   │
│  │  │  └──────────┘  └──────────┘     │  │   │
│  │  └──────────────────────────────────┘  │   │
│  │                                          │   │
│  │  ┌──────────────────────────────────┐  │   │
│  │  │  Config & Utils                  │  │   │
│  │  │  • Vault detection (ctx.cwd)     │  │   │
│  │  │  • Config management             │  │   │
│  │  │  • Graceful degradation          │  │   │
│  │  └──────────────────────────────────┘  │   │
│  └──────────────────────────────────────┘  │   │
└─────────────────────────────────────────────────┘
```

### 2.2 数据流

**自动召回流程**（主要路径）：
```
1. 用户提问
   ↓
2. before_agent_start hook触发
   ↓
3. 检测vault（ctx.cwd → .pi-wiki/）
   ↓
4. 加载或构建索引
   ├─ 成功 → 继续
   └─ 失败 → 优雅降级（静默失败或简单文件搜索）
   ↓
5. 搜索相关页面（用户prompt作为查询）
   ↓
6. 决定渲染模式
   ├─ vault ≤ 50页 → full preview（240字符excerpt）
   └─ vault > 50页 → links-first（80字符snippet）
   ↓
7. 格式化为context（Markdown）
   ↓
8. 注入为tail user message（保持prompt cache稳定）
   ↓
9. 显示状态："🧠 Wiki — recalled 3 page(s)"
   ↓
10. LLM处理（已有相关知识，直接回答）
```

**工具调用流程**（辅助路径）：
```
1. LLM需要更多信息
   ↓
2. 调用wiki_read(path)或wiki_search(query)
   ↓
3. 工具执行（使用相同的底层模块）
   ↓
4. 返回结果
   ↓
5. LLM基于结果继续
```

### 2.3 模块设计

**已完成的模块（v2）**：
1. **Index Layer（索引层）**
   - `src/index/parser.mjs`：Markdown解析
   - `src/index/storage.mjs`：索引存储
   - `src/index/builder.mjs`：索引构建
   - 状态：✅ 已完成，质量高，可直接复用

2. **Search Layer（检索层）**
   - `src/search/tokenizer.mjs`：分词
   - `src/search/scorer.mjs`：TF-IDF打分
   - `src/search/recall.mjs`：召回逻辑
   - 状态：✅ 已完成，召回率100%，可直接复用

**需要新增的模块（v3）**：
3. **Lifecycle Layer（生命周期层）**
   - `src/lifecycle/auto-recall.mjs`：before_agent_start实现
   - `src/lifecycle/session-init.mjs`：session_start实现
   - 状态：❌ 待实现（**核心新增**）

4. **Config Layer（配置层）**
   - `src/config/vault-detection.mjs`：Vault检测（ctx.cwd）
   - `src/config/config-loader.mjs`：配置加载
   - `src/config/defaults.mjs`：默认配置
   - 状态：❌ 待实现

5. **Utils Layer（工具层）**
   - `src/utils/text-normalization.mjs`：改进的文本规范化
   - `src/utils/graceful-degradation.mjs`：优雅降级辅助
   - `src/utils/format.mjs`：结果格式化
   - 状态：❌ 待实现

**需要重构的模块**：
6. **Tools Layer（工具层）**
   - `src/tools/wiki-search.mjs`：改用ctx.cwd，添加links-first
   - `src/tools/wiki-read.mjs`：改用ctx.cwd
   - 状态：⚠️ 需重构

7. **Extension Entry（扩展入口）**
   - `src/index.ts`：注册hooks和tools
   - 状态：⚠️ 需重构

---

## 三、实施计划

### 3.1 Phase 1：核心重构（1-2周）

**目标**：实现自动召回，对齐核心价值

#### Step 1.1：Config Layer（配置层）【2天】

**任务**：
1. 实现vault检测（`vault-detection.mjs`）
   - 从ctx.cwd向上查找`.pi-wiki/`目录
   - 支持项目内vault和父目录vault
   - 缓存检测结果（性能优化）

2. 实现配置加载（`config-loader.mjs`）
   - 读取`.pi-wiki/config.json`
   - 支持配置选项：
     - `recallEnabled: boolean`（默认true）
     - `recallMaxResults: number`（默认3）
     - `recallMinScore: number`（默认5）
     - `linksFirstThreshold: number`（默认50）
     - `autoRebuildIndex: boolean`（默认true）
   - 合并默认值

3. 实现默认配置（`defaults.mjs`）
   - 导出常量
   - 便于测试和维护

**验收标准**：
- ✅ 能正确检测vault（从任意子目录）
- ✅ 能加载配置文件
- ✅ 缺少配置时使用默认值
- ✅ 单元测试通过

**示例代码**：
```typescript
// src/config/vault-detection.ts
export function detectVault(cwd: string | undefined): VaultInfo | null {
  if (!cwd) return null;
  
  let current = cwd;
  while (current !== '/') {
    const piWikiPath = join(current, '.pi-wiki');
    if (existsSync(piWikiPath)) {
      return {
        root: current,
        configPath: join(piWikiPath, 'config.json'),
        indexPath: join(piWikiPath, 'index.json')
      };
    }
    current = dirname(current);
  }
  
  return null;
}
```

#### Step 1.2：Before_Agent_Start Hook【3-4天】

**任务**：
1. 实现自动召回逻辑（`auto-recall.mjs`）
   - 检测vault
   - 加载或构建索引（优雅降级）
   - 搜索相关页面（用户prompt作为查询）
   - 决定links-first或full preview
   - 格式化context
   - 注入为tail message

2. 实现context格式化
   - Links-first模式：`[[path]]: title — snippet...`
   - Full preview模式：完整excerpt
   - 添加提示："Use wiki_read for full content"

3. 优雅降级
   - 无vault → 静默跳过
   - 索引加载失败 → 尝试重建 → 失败则跳过
   - 搜索失败 → 记录错误，静默跳过
   - **原则**："Recall failure must never break agent turn"

4. 状态显示
   - 使用`ctx.ui.setStatus()`
   - 显示召回页面数
   - 错误时显示警告

**验收标准**：
- ✅ 自动召回工作（用户提问时自动注入相关页面）
- ✅ Links-first模式正确触发（vault>50页时）
- ✅ 所有failure模式都优雅降级（不阻止agent）
- ✅ 状态正确显示
- ✅ Context注入为tail message（不破坏prompt cache）
- ✅ 集成测试通过

**示例代码**：
```typescript
// src/lifecycle/auto-recall.ts
export function registerAutoRecall(pi: ExtensionAPI) {
  pi.on("before_agent_start", async (event, ctx) => {
    try {
      // 1. 检测vault
      const vault = detectVault(ctx.cwd);
      if (!vault) return;
      
      // 2. 加载配置
      const config = loadConfig(vault.configPath);
      if (!config.recallEnabled) return;
      
      // 3. 加载或构建索引（优雅降级）
      let index;
      try {
        index = loadIndex(vault.root);
      } catch {
        if (!config.autoRebuildIndex) return;
        try {
          index = buildAndSaveIndex(vault.root);
        } catch {
          return;  // 静默失败
        }
      }
      
      // 4. 搜索
      const results = await search(
        vault.root,
        event.prompt,
        { 
          limit: config.recallMaxResults,
          minScore: config.recallMinScore 
        }
      );
      
      if (results.results.length === 0) return;
      
      // 5. 决定模式
      const pageCount = Object.keys(index.files).length;
      const linksFirst = pageCount > config.linksFirstThreshold;
      
      // 6. 格式化
      const context = formatRecallContext(results, linksFirst);
      
      // 7. 显示状态
      if (ctx.hasUI) {
        ctx.ui.setStatus(
          "wiki",
          `🧠 Wiki — recalled ${results.results.length} page(s)`
        );
      }
      
      // 8. 注入
      return {
        message: {
          role: "user",
          content: context
        }
      };
    } catch (error) {
      // 记录但不阻止
      console.error('[wiki] Auto-recall failed:', error);
      return;
    }
  });
}
```

#### Step 1.3：工具层重构【2天】

**任务**：
1. 重构wiki_search
   - 改用`detectVault(ctx.cwd)`
   - 移除vault参数（或改为可选override）
   - 添加links-first mode
   - 添加label字段
   - 改进错误消息

2. 重构wiki_read
   - 改用`detectVault(ctx.cwd)`
   - 移除vault参数
   - 添加label字段

3. 统一代码风格
   - 使用相同的vault检测
   - 使用相同的错误处理
   - 使用相同的格式化

**验收标准**：
- ✅ 工具不需要vault参数（自动检测）
- ✅ Links-first mode工作
- ✅ 错误消息详细、有用
- ✅ 与自动召回共享代码

#### Step 1.4：Utils Layer（工具函数）【1-2天】

**任务**：
1. 改进文本规范化（`text-normalization.mjs`）
   - 使用NFKC Unicode规范化
   - 处理多语言
   - 改进分词（overlapping bigrams/trigrams）

2. 优雅降级辅助（`graceful-degradation.mjs`）
   - `tryOrDefault(fn, defaultValue)`
   - `fallbackChain([fn1, fn2, fn3])`
   - 日志记录

3. 结果格式化（`format.mjs`）
   - `formatRecallContext(results, linksFirst)`
   - `formatSearchResults(results, linksFirst)`
   - `formatErrorMessage(error)`

**验收标准**：
- ✅ 文本规范化更健壮
- ✅ 优雅降级辅助函数可复用
- ✅ 格式化函数统一
- ✅ 单元测试通过

#### Step 1.5：Extension Entry重构【1天】

**任务**：
1. 重构`src/index.ts`
   - 注册before_agent_start hook
   - 注册工具（重构后的版本）
   - 初始化日志
   - 错误处理

2. 清理代码
   - 删除冗余文件（如果有）
   - 统一代码风格
   - 添加注释

**验收标准**：
- ✅ 扩展正确加载
- ✅ Hooks注册
- ✅ 工具注册
- ✅ 代码清晰

#### Step 1.6：集成测试【2-3天】

**任务**：
1. 端到端测试
   - 在实际Pi环境中加载扩展
   - 测试自动召回
   - 测试工具调用
   - 测试failure模式

2. 性能测试
   - 自动召回响应时间
   - 大vault性能
   - 索引构建时间

3. 回归测试
   - 确保原有的召回率（100%）保持
   - 确保底层功能不受影响

**验收标准**：
- ✅ 自动召回工作正常
- ✅ 所有failure模式优雅降级
- ✅ 性能达标（p95 < 300ms）
- ✅ 召回率保持100%

#### Step 1.7：文档更新【1天】

**任务**：
1. 更新README
   - 说明自动召回功能
   - 说明不需要手动配置vault
   - 说明配置选项
   - 更新使用示例

2. 更新验收报告
   - 标记Phase 1完成
   - 记录新增功能
   - 更新测试结果

3. 创建用户指南
   - 如何使用自动召回
   - 如何配置
   - 故障排查

**验收标准**：
- ✅ 文档完整、准确
- ✅ 示例可运行
- ✅ 配置选项说明清晰

### 3.2 Phase 1验收标准

**功能验收**：
1. ✅ 自动召回工作（before_agent_start hook）
2. ✅ Vault自动检测（ctx.cwd）
3. ✅ Links-first mode（vault>50页）
4. ✅ 优雅降级（所有failure模式）
5. ✅ 状态显示（ctx.ui.setStatus）
6. ✅ 配置管理（per-vault配置）
7. ✅ 工具可用（wiki_search、wiki_read）

**性能验收**：
1. ✅ p95 < 300ms（自动召回响应时间）
2. ✅ 冷启动 < 60s（索引构建）
3. ✅ 召回率 ≥ 100%（保持v2水平）

**用户体验验收**：
1. ✅ 用户提问时自动看到相关页面（无需调用工具）
2. ✅ 大vault时使用links-first（节省context）
3. ✅ 状态可见（知道wiki在工作）
4. ✅ 错误友好（失败不阻止agent）

**代码质量验收**：
1. ✅ 所有测试通过（单元、集成、回归）
2. ✅ 代码风格统一
3. ✅ 注释完整
4. ✅ 无技术债务

### 3.3 Phase 2：Semantic Search（可选，2-3周）

**目标**：添加语义搜索，实现hybrid search

#### Step 2.1：Embeddings基础设施【1周】

**任务**：
1. 实现embeddings生成
   - 支持OpenAI API
   - 支持本地模型（可选）
   - 批量处理

2. 实现embeddings存储
   - `.pi-wiki/embeddings.json`
   - 向量压缩（可选）
   - 增量更新

3. 实现embedding查询
   - 缓存查询向量
   - Cosine similarity计算
   - 性能优化

**验收标准**：
- ✅ 能生成和存储embeddings
- ✅ 能查询相似向量
- ✅ 性能达标

#### Step 2.2：Hybrid Search【1周】

**任务**：
1. 实现score fusion
   - `fuseScores(lexical, cosine, weight)`
   - 可配置的权重
   - 最小cosine阈值

2. 三层优雅降级
   - 无embeddings → 纯lexical
   - 无embedder配置 → 纯lexical
   - Embedding查询失败 → 纯lexical

3. 配置选项
   - `semanticWeight: number`（0-1，默认0.5）
   - `semanticMinCosine: number`（默认0.2）
   - `embedder: string`（模型名称）

**验收标准**：
- ✅ Hybrid search工作
- ✅ 召回率提升（或至少保持）
- ✅ 优雅降级工作
- ✅ 配置灵活

#### Step 2.3：工具集成【几天】

**任务**：
1. 添加wiki_reindex_embeddings工具
2. 自动检测是否有embeddings
3. 文档更新

**验收标准**：
- ✅ 工具可用
- ✅ 文档完整

### 3.4 Phase 3：Multi-Vault Support（可选，1-2周）

**目标**：支持personal + project双vault

**任务**：
1. 实现personal vault检测
2. 实现双vault搜索
3. 结果合并与去重
4. Ambient模式配置

**验收标准**：
- ✅ 能同时搜索两个vault
- ✅ 结果正确合并
- ✅ 配置灵活

### 3.5 Phase 4：高级功能（可选，按需）

**可能的功能**：
1. wiki_lint：健康检查
2. wiki_status：状态报告
3. 双链扩展（wiki_links）
4. 监控与统计

**原则**：按需添加，不过度设计

---

## 四、技术规范

### 4.1 代码规范

**目录结构**（v3）：
```
pi-obsidian-wiki/
├── src/
│   ├── index.ts                    # 扩展入口（重构）
│   ├── lifecycle/                  # 生命周期层（新增）
│   │   ├── auto-recall.ts         # before_agent_start
│   │   └── session-init.ts        # session_start
│   ├── config/                     # 配置层（新增）
│   │   ├── vault-detection.ts     # Vault检测
│   │   ├── config-loader.ts       # 配置加载
│   │   └── defaults.ts            # 默认配置
│   ├── index/                      # 索引层（保留v2）
│   │   ├── parser.mjs             # Markdown解析
│   │   ├── storage.mjs            # 索引存储
│   │   └── builder.mjs            # 索引构建
│   ├── search/                     # 检索层（保留v2）
│   │   ├── tokenizer.mjs          # 分词
│   │   ├── scorer.mjs             # 打分
│   │   └── recall.mjs             # 召回
│   ├── tools/                      # 工具层（重构）
│   │   ├── wiki-search.ts         # 搜索工具
│   │   └── wiki-read.ts           # 读取工具
│   └── utils/                      # 工具函数（新增）
│       ├── text-normalization.ts  # 文本规范化
│       ├── graceful-degradation.ts# 优雅降级
│       └── format.ts              # 格式化
├── test/                           # 测试
│   ├── unit/                       # 单元测试
│   ├── integration/                # 集成测试
│   └── e2e/                        # 端到端测试
├── docs/                           # 文档
│   ├── README.md                   # 用户文档
│   ├── DEVELOPMENT-PLAN.md         # 本文件（v3）
│   ├── DEEP-LEARNING-RETROSPECTIVE.md  # 学习复盘
│   └── API.md                      # API文档（新增）
└── scripts/                        # 脚本
    └── setup-fixtures.sh
```

**命名约定**：
- TypeScript文件：kebab-case（`auto-recall.ts`）
- ESM文件：`.mjs`扩展名
- 类型文件：`.d.ts`
- 测试文件：`*.test.ts`

**代码风格**：
- TypeScript strict mode
- ESLint + Prettier
- 详细注释（特别是复杂逻辑）
- 类型定义完整

### 4.2 配置格式

**Vault配置**（`.pi-wiki/config.json`）：
```json
{
  "version": "1.0",
  "recall": {
    "enabled": true,
    "maxResults": 3,
    "minScore": 5,
    "linksFirstThreshold": 50
  },
  "index": {
    "autoRebuild": true,
    "excludePaths": ["raw/", ".trash/"]
  },
  "semantic": {
    "enabled": false,
    "weight": 0.5,
    "minCosine": 0.2,
    "embedder": "openai:text-embedding-3-small"
  }
}
```

**默认值**：
```typescript
export const DEFAULT_CONFIG = {
  recall: {
    enabled: true,
    maxResults: 3,
    minScore: 5,
    linksFirstThreshold: 50
  },
  index: {
    autoRebuild: true,
    excludePaths: []
  },
  semantic: {
    enabled: false,
    weight: 0.5,
    minCosine: 0.2,
    embedder: null
  }
};
```

### 4.3 Context格式

**Links-First模式**（vault>50页）：
```markdown
## Wiki Recall (3 pages)

- [[concepts/mihomo-dns]]: mihomo DNS配置 — 介绍如何配置mihomo的DNS设置，包括fallback策略和nameserver...
- [[operations/network-troubleshooting]]: 网络故障排查 — 常见网络问题的诊断和解决方法，包括DNS解析...
- [[references/mihomo-config]]: mihomo配置参考 — mihomo完整配置文件说明...

💡 Use wiki_read for full content
```

**Full Preview模式**（vault≤50页）：
```markdown
## Wiki Recall (3 pages)

### [[concepts/mihomo-dns]]: mihomo DNS配置

介绍如何配置mihomo的DNS设置，包括fallback策略和nameserver选择。主要内容包括：DNS配置结构、fallback-filter规则、nameserver策略...（完整240字符excerpt）

### [[operations/network-troubleshooting]]: 网络故障排查

常见网络问题的诊断和解决方法...
```

### 4.4 错误处理

**优雅降级原则**：
```typescript
// ✅ 正确：静默降级
try {
  const index = loadIndex(vault.root);
} catch {
  // 尝试重建
  try {
    index = buildAndSaveIndex(vault.root);
  } catch {
    return;  // 静默失败，不阻止agent
  }
}

// ❌ 错误：抛出异常阻止agent
const index = loadIndex(vault.root);  // 失败会中断
```

**错误消息格式**：
```typescript
return {
  content: [{
    type: "text",
    text: [
      `❌ Wiki Search Failed`,
      ``,
      `**Error**: ${error.message}`,
      ``,
      `**Troubleshooting**:`,
      `1. Check vault path: ${vaultPath}`,
      `2. Try rebuilding index`,
      `3. Check .pi-wiki/ exists`
    ].join('\n')
  }],
  details: {
    error: error.message,
    vault: vaultPath,
    diagnostics: [{
      code: 'SEARCH_FAILED',
      message: error.message,
      severity: 'error'
    }]
  },
  isError: true
};
```

### 4.5 性能要求

**响应时间**：
- Auto-recall：p95 < 300ms（包括索引加载、搜索、格式化）
- wiki_search：p95 < 300ms
- wiki_read：p95 < 100ms（简单文件读取）

**索引构建**：
- 冷启动：< 60s（2,500页）
- 增量更新：< 5s（1,000页）

**内存使用**：
- 索引大小：< 10MB（2,500页）
- 运行时内存：< 50MB

**优化策略**：
- 索引缓存（避免重复加载）
- 增量更新（只重建变化的文件）
- 懒加载（按需加载页面内容）

---

## 五、测试策略

### 5.1 测试层次

**单元测试**（已有）：
- parser.mjs：10个测试
- storage.mjs：12个测试
- tokenizer、scorer：待补充

**新增单元测试**：
- vault-detection：5-10个测试
- config-loader：5-10个测试
- text-normalization：10个测试
- format：5个测试

**集成测试**（已有）：
- builder.mjs：7个测试
- recall.mjs：待补充

**新增集成测试**：
- auto-recall：10个测试（各种场景）
- tools（重构后）：5个测试

**端到端测试**（新增）：
- 在实际Pi环境中测试
- 自动召回场景
- 工具调用场景
- Failure模式

### 5.2 回归测试

**保持原有的回归测试**：
- test/regression-queries.json：30条查询
- 召回率：≥100%（保持v2水平）

**新增回归场景**：
- 自动召回场景（10个）
- Links-first场景（5个）
- Failure降级场景（10个）

### 5.3 性能测试

**基准测试**：
- 小vault（10页）
- 中vault（100页）
- 大vault（1,000页）
- 超大vault（2,500页）

**测试指标**：
- 自动召回响应时间（p50, p95, p99）
- 索引构建时间
- 内存使用
- Context大小

---

## 六、质量保证

### 6.1 代码审查清单

**功能**：
- [ ] 自动召回工作正常
- [ ] 所有failure模式优雅降级
- [ ] 配置加载正确
- [ ] 工具可用

**性能**：
- [ ] 响应时间达标
- [ ] 内存使用合理
- [ ] 索引大小合理

**代码质量**：
- [ ] 类型定义完整
- [ ] 注释清晰
- [ ] 无重复代码
- [ ] 错误处理完整

**测试**：
- [ ] 单元测试通过
- [ ] 集成测试通过
- [ ] 回归测试通过
- [ ] 端到端测试通过

**文档**：
- [ ] README完整
- [ ] API文档准确
- [ ] 示例可运行
- [ ] 配置说明清晰

### 6.2 发布检查清单

**功能验收**：
- [ ] 所有Phase 1功能完成
- [ ] 自动召回在实际Pi中测试通过
- [ ] 工具在实际Pi中测试通过

**性能验收**：
- [ ] 性能测试通过
- [ ] 回归测试通过
- [ ] 无明显性能退化

**文档验收**：
- [ ] 用户文档完整
- [ ] API文档准确
- [ ] 示例可运行

**代码验收**：
- [ ] 所有测试通过
- [ ] 代码审查通过
- [ ] 无已知bug

---

## 七、风险管理

### 7.1 技术风险

**风险1：Before_agent_start性能**
- **描述**：自动召回可能影响agent响应时间
- **概率**：中
- **影响**：高
- **缓解**：
  - 限制maxResults（默认3）
  - 索引缓存
  - 异步加载索引
  - 性能测试验证

**风险2：Context window消耗**
- **描述**：自动注入可能消耗过多context
- **概率**：中
- **影响**：中
- **缓解**：
  - Links-first mode（vault>50页）
  - 限制maxResults
  - 可配置关闭（recallEnabled: false）

**风险3：Graceful degradation失效**
- **描述**：某些failure模式未处理，阻止agent
- **概率**：低
- **影响**：高
- **缓解**：
  - 全面测试failure模式
  - Top-level try-catch
  - 详细日志

**风险4：Vault检测误判**
- **描述**：错误检测为vault或未检测到vault
- **概率**：低
- **影响**：中
- **缓解**：
  - 严格的检测逻辑（必须有.pi-wiki/）
  - 单元测试覆盖各种场景
  - 用户可override（vault参数）

### 7.2 进度风险

**风险1：时间估算偏差**
- **描述**：实际开发时间超过估算
- **概率**：中
- **影响**：中
- **缓解**：
  - 1-2周的buffer
  - 可选功能延后（Phase 2-4）
  - 每周检查进度

**风险2：依赖变化**
- **描述**：Pi API变化导致适配问题
- **概率**：低
- **影响**：高
- **缓解**：
  - 关注Pi更新
  - 版本锁定
  - 适配层设计

### 7.3 质量风险

**风险1：测试覆盖不足**
- **描述**：某些场景未测试到
- **概率**：中
- **影响**：中
- **缓解**：
  - 详细的测试计划
  - 端到端测试
  - 用户反馈

**风险2：性能退化**
- **描述**：新功能影响性能
- **概率**：低
- **影响**：中
- **缓解**：
  - 性能测试
  - 基准对比
  - 性能预算

---

## 八、成功标准

### 8.1 Phase 1成功标准

**功能标准**：
1. ✅ 用户提问时，自动看到3个相关wiki页面（无需调用工具）
2. ✅ 大vault（>50页）时使用links-first模式
3. ✅ 所有failure模式优雅降级（不阻止agent）
4. ✅ 工具可用（wiki_search、wiki_read）
5. ✅ 配置可定制（per-vault配置）

**性能标准**：
1. ✅ 自动召回响应时间p95 < 300ms
2. ✅ 召回率≥100%（保持v2水平）
3. ✅ 索引构建<60s（2,500页）

**用户体验标准**：
1. ✅ 不需要手动配置vault路径（自动检测）
2. ✅ 看到wiki状态（status bar显示）
3. ✅ 错误友好（失败不破坏体验）
4. ✅ Context不浪费（links-first）

**代码质量标准**：
1. ✅ 所有测试通过（≥100个测试）
2. ✅ 代码审查通过
3. ✅ 文档完整
4. ✅ 无已知技术债务

### 8.2 与zosmaai对齐标准

**已对齐**：
- ✅ 自动召回（before_agent_start）
- ✅ Vault检测（ctx.cwd）
- ✅ Links-first mode
- ✅ 优雅降级
- ✅ 状态反馈
- ✅ 配置管理

**Phase 2对齐**（可选）：
- ⏸️ Semantic search
- ⏸️ Hybrid search

**Phase 3对齐**（可选）：
- ⏸️ Multi-vault

**不对齐**（简化）：
- ❌ 4层vault架构（我们只支持标准Obsidian）
- ❌ 高级功能（capture、observe、retro等）
- ❌ QMD支持
- ❌ Trajectories

---

## 九、附录

### A. 术语表

- **Auto-recall**：自动召回，before_agent_start hook自动搜索并注入相关页面
- **Links-first mode**：链接优先模式，只显示链接和简短snippet，节省context
- **Graceful degradation**：优雅降级，failure时降级为更简单的模式，不阻止系统
- **Hybrid search**：混合搜索，lexical + semantic
- **Vault**：Obsidian vault，Markdown笔记仓库
- **ctx.cwd**：当前工作目录，用于自动检测vault

### B. 参考资料

**Pi官方文档**：
- `/home/hermes/projects/pi-web/node_modules/@earendil-works/pi-coding-agent/docs/extensions.md`
- `/home/hermes/projects/pi-web/node_modules/@earendil-works/pi-coding-agent/examples/extensions/`

**参考项目**：
- zosmaai/pi-llm-wiki：`~/projects/pi-llm-wiki/`
- 特别关注：
  - `extensions/llm-wiki/index.ts`：扩展入口，lifecycle hooks
  - `extensions/llm-wiki/lib/recall.ts`：混合搜索实现
  - `extensions/llm-wiki/lib/tools.ts`：工具实现

**我们的文档**：
- `docs/DEEP-LEARNING-RETROSPECTIVE.md`：学习复盘（28,000字）
- `docs/STAGE-0-ACCEPTANCE.md`：阶段0验收
- `docs/STAGE-1-ACCEPTANCE.md`：阶段1验收（v2）

### C. 决策记录

**DR-01：使用ctx.cwd而非环境变量**
- **日期**：2026-11-17
- **决策**：Vault检测使用ctx.cwd向上查找.pi-wiki/，而非WIKI_HOME环境变量
- **理由**：
  - 更灵活（支持多项目）
  - 自动适应（切换目录自动切换vault）
  - 符合Pi生态（zosmaai的做法）
  - 不需要手动配置
- **影响**：需要重构工具层

**DR-02：Before_agent_start为核心价值**
- **日期**：2026-11-17
- **决策**：核心价值从"搜索工具"改为"自动注入"
- **理由**：
  - 用户体验更好（无需记得调用工具）
  - Token效率更高（减少tool call）
  - 对齐zosmaai核心价值
  - 符合Pi lifecycle hooks设计
- **影响**：架构从"工具驱动"改为"自动注入+工具辅助"

**DR-03：Links-First Mode**
- **日期**：2026-11-17
- **决策**：Vault>50页时使用links-first模式
- **理由**：
  - Context window宝贵
  - 大vault时全量preview浪费
  - LLM可根据snippet决定是否需要完整内容
  - 可配置阈值
- **影响**：需要实现两种格式化模式

**DR-04：Semantic Search为可选（Phase 2）**
- **日期**：2026-11-17
- **决策**：Semantic search不是Phase 1必需，延后到Phase 2
- **理由**：
  - Lexical search已达100%召回率
  - Semantic需要额外基础设施（embeddings）
  - 增加复杂度
  - 可作为增强功能后续添加
- **影响**：Phase 1聚焦核心功能

**DR-05：简化功能集（对齐但不完全复制zosmaai）**
- **日期**：2026-11-17
- **决策**：对齐zosmaai的production-ready水平，但不实现所有功能
- **理由**：
  - 核心价值对齐（自动召回、优雅降级等）
  - 功能聚焦（支持标准Obsidian，不支持4层架构）
  - 避免过度设计
  - 保持可维护性
- **影响**：功能集更小但质量不妥协

---

**版本历史**：
- v1.0（已废弃）：初始方案
- v2.0（部分完成）：添加了索引层和检索层，但缺少自动召回
- v3.0（当前）：重大重构，对齐production-ready水平

**批准人**：_______________  
**日期**：_______________
