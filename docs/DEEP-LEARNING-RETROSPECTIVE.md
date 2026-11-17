# 深度学习与复盘报告

**日期**：2026-11-17  
**主题**：Pi扩展规范学习与pi-obsidian-wiki方案复盘

---

## 执行摘要

经过深入学习Pi扩展官方文档和zosmaai/pi-llm-wiki的production实现，发现我们的开发方向存在**重大偏离**。核心问题是：

1. ❌ **最大遗漏**：没有实现`before_agent_start` hook的自动召回（zosmaai的核心价值）
2. ❌ **架构问题**：只实现了工具层，忽略了lifecycle hooks和自动注入
3. ⚠️ **性能缺陷**：缺少context优化（links-first mode）、优雅降级、配置管理
4. ✅ **底层正确**：索引层和检索层的实现质量高，召回率100%

**建议**：重大方向调整，从"工具驱动"改为"自动注入+工具辅助"架构。

---

## 一、Pi扩展规范学习总结

### 1.1 核心概念

**工具注册的正确方式**：

```typescript
// 方式1：直接注册（我们的方式）✅ 可行
pi.registerTool({
  name: "tool_name",
  label: "Tool Label",  // ⚠️ 我们遗漏了
  description: "...",
  promptSnippet: "...",
  promptGuidelines: [...],
  annotations: {  // ⚠️ 我们后来补上了
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  },
  namespace: {...},  // ⚠️ 我们有
  parameters: Type.Object({...}),
  async execute(toolCallId, params, signal, onUpdate, ctx) {
    // signal检查 ✅ 我们有
    // onUpdate进度 ⚠️ 我们没用
    // ctx.cwd ❌ 我们没用，用了环境变量
    // ctx.hasUI ❌ 我们没检查
    return {
      content: [{type: "text", text: "..."}],  // ✅
      details: {...},  // ✅
      isError: true  // ✅ 我们有
    };
  }
});

// 方式2：使用defineTool（示例的方式）✅ 也可行
const tool = defineTool({...});
pi.registerTool(tool);
```

**Type导入**：
- `import { Type } from "typebox";` ✅ 正确
- `import { Type } from "@earendil-works/pi-ai";` ✅ 也可以
- 两种都支持！

### 1.2 关键字段说明

| 字段 | 必需？ | 用途 | 我们的状态 |
|---|---|---|---|
| `name` | ✅ | 工具名称 | ✅ 有 |
| `label` | ❌ | UI显示名称 | ❌ 缺失 |
| `description` | ✅ | 工具描述 | ✅ 有 |
| `promptSnippet` | ❌ | 在`<tools>`显示的简介 | ✅ 有 |
| `promptGuidelines` | ❌ | 添加到`<rules>`的指南 | ✅ 有 |
| `annotations` | ❌ | 工具属性提示（MCP标准） | ✅ 有 |
| `namespace` | ❌ | 工具分组 | ✅ 有 |
| `parameters` | ✅ | TypeBox参数schema | ✅ 有 |
| `execute` | ✅ | 执行函数（5个参数） | ✅ 有 |
| `renderResult` | ❌ | 自定义结果渲染 | ❌ 缺失 |
| `outputSchema` | ❌ | 结构化输出schema | ❌ 缺失 |
| `exposure` | ❌ | 工具暴露模式（默认direct） | ✅ 默认正确 |
| `executionMode` | ❌ | 并行/顺序（默认并行） | ✅ 默认正确 |

### 1.3 execute函数的正确签名

```typescript
async execute(
  toolCallId: string,      // 工具调用ID
  params: any,             // 参数（已验证）
  signal: AbortSignal | undefined,  // 取消信号
  onUpdate: ((partial: ToolResult) => void) | undefined,  // 进度回调
  ctx: ExtensionContext    // 上下文（cwd, mode, hasUI, ui, ...）
): Promise<ToolResult>
```

**关键点**：
- `ctx.cwd`：当前工作目录（应该用它确定vault，而不是环境变量！）
- `ctx.hasUI`：是否可以使用UI方法
- `ctx.ui`：UI方法（notify, confirm, input, setStatus等）
- `signal?.aborted`：检查取消
- `onUpdate`：发送进度更新（长任务必备）

### 1.4 Lifecycle Hooks（生命周期钩子）

**我们完全遗漏的关键功能**：

```typescript
// ❌ 我们没有用这个！但这是zosmaai的核心！
pi.on("before_agent_start", async (event, ctx) => {
  // 在每个agent turn之前执行
  // 自动搜索相关页面并注入context
  const results = await searchWiki(...);
  
  return {
    systemPrompt: "...",  // 修改系统提示
    message: {...}        // 注入额外消息
  };
});

// 其他重要hooks：
pi.on("session_start", async (event, ctx) => {});
pi.on("tool_call", async (event, ctx) => {});  // 权限gate
pi.on("input", async (event, ctx) => {});
```

**before_agent_start的价值**：
- LLM不需要记得调用wiki_search
- 相关知识自动注入
- 用户体验更流畅
- 减少token消耗（不需要工具调用）

### 1.5 Context Optimization（上下文优化）

**Dynamic Context Injection**：
```typescript
// 将动态内容注入为tail message，而非system prompt
// 保持prompt cache稳定性
const { systemPrompt, message } = buildAgentStartInjection(priorSystemPrompt, [dynamicContext]);
```

**原理**：
- System prompt应该保持稳定（cache friendly）
- 动态内容（recall结果）作为单独的assistant message注入
- 避免因为recall结果变化而破坏prompt cache

### 1.6 UI和反馈

```typescript
// 状态显示
ctx.ui.setStatus("llm-wiki", "🧠 Wiki — recalled 3 pages");

// 通知
ctx.ui.notify("Index rebuilt", "success");

// 对话框
const confirmed = await ctx.ui.confirm("Rebuild index?");

// 工作指示器
ctx.ui.setWorkingMessage("Building index...");
```

**我们的问题**：
- 只用了console.log
- 没有状态显示
- 没有用户反馈

### 1.7 Mode Behavior（模式行为）

```typescript
if (ctx.mode === "tui") {
  // TUI特定功能
}

if (ctx.hasUI) {
  // 可以使用UI方法（TUI和RPC）
}
```

**模式**：
- `"tui"`：完整TUI
- `"rpc"`：JSON-RPC协议
- `"json"`：事件流（无UI）
- `"print"`：无UI

---

## 二、zosmaai/pi-llm-wiki深度分析

### 2.1 项目规模

**代码量**：
- 扩展入口：200行（复杂的初始化和hook注册）
- lib/tools.ts：1400行（14个工具）
- lib/recall.ts：1100行（混合搜索核心）
- lib/indexing.ts、qmd-indexing.ts、embeddings.ts等：数千行

**工具列表**（14+3）：
1. `wiki_bootstrap`：初始化vault
2. `wiki_capture_source`：捕获来源
3. `wiki_ingest`：摄入和合成
4. `wiki_ensure_page`：确保页面存在
5. `wiki_search`：搜索页面
6. `wiki_lint`：健康检查
7. `wiki_status`：状态报告
8. `wiki_rebuild_meta`：重建元数据
9. `wiki_reindex_embeddings`：重建embeddings
10. `wiki_reindex`：重建lexical索引
11. `wiki_log_event`：记录事件
12. `wiki_watch`：监控变化
13. `wiki_observe`：观察和总结
14. `wiki_retro`：回顾和更新
15-17. 可选的trajectory工具（capture/distill/recall skill）

### 2.2 核心架构

**四层架构**：
1. **Raw层**：原始来源文件（read-only）
2. **Meta层**：元数据和索引（自动生成）
3. **Knowledge层**：知识文档（用户编辑）
4. **Pub层**：发布输出

**分层vault系统**：
- Personal vault：个人永久知识库
- Project vault：项目特定知识
- Ambient模式：personal vault可以ambient激活

**Background Runtime**：
- 后台线程执行长任务
- 避免阻塞agent turn
- 通过`runtime.report()`报告结果

### 2.3 混合搜索架构

**Hybrid = Lexical + Semantic**：

```typescript
function fuseScores(lexical: number, cosine: number, weight: number): number {
  return lexical + weight * SEMANTIC_SCALE * Math.max(cosine, 0);
}

// SEMANTIC_SCALE = 12：一个完美语义匹配相当于12分lexical
// DEFAULT_SEMANTIC_WEIGHT = 0.5：默认混合权重
// SEMANTIC_MIN_COSINE = 0.2：过滤几乎正交的页面
```

**关键设计决策**：
1. **Semantic是增强，不是替代**：lexical得分保持绝对尺度
2. **向后兼容**：无semantic信号时退化为纯lexical
3. **性能优化**：embeddings预计算，查询时无LLM调用
4. **离线友好**：lexical路径保持同步和离线

**三层优雅降级**：
```typescript
// 1. Fast path：无embeddings → 纯lexical
if (!anyEmbeddings) {
  return searchWikiLayered(...);
}

// 2. No embedder：有embeddings但无配置 → 纯lexical
if (!embedder) {
  return searchWikiLayered(...);
}

// 3. Embedding failure：网络/API错误 → 纯lexical
try {
  const queryVector = await embedQuery(...);
} catch {
  semantic = undefined;
}
```

**Production-Ready原则**：
> "Network/embedding failure must never break recall"

### 2.4 Links-First Mode（链接优先模式）

**触发条件**：
```typescript
const DEFAULT_RECALL_LINKS_THRESHOLD = 50;

if (pageCount > 50) {
  // Links-first: 只返回[[link]] + 80字符snippet
} else {
  // Full preview: 返回完整preview
}
```

**为什么重要**：
- 大vault时，内联所有preview浪费context window
- LLM可以根据snippet决定是否需要read完整内容
- 按需展开（expand on demand）
- 可配置阈值

### 2.5 文本处理

**规范化**：
```typescript
function normalizeText(value: unknown): string {
  return flattenSearchValue(value)
    .toLowerCase()
    .normalize("NFKC")  // Unicode规范化
    .replace(/[-_./\\]+/g, " ")
    .replace(/[\p{P}\p{S}]+/gu, " ")  // 移除标点
    .replace(/\s+/g, " ")
    .trim();
}
```

**分词**：
- 保留完整规范化查询（精确短语优先）
- 空格分隔的token
- 拉丁/数字运行
- CJK overlapping bigrams和trigrams
- 去重

**比我们复杂得多，但更健壮**：
- 支持多语言
- Unicode友好
- 处理各种edge cases

### 2.6 配置管理

**Per-Vault配置**：
```typescript
interface TaskConfig {
  semanticWeight?: number;          // 语义权重（0-1）
  recallLinksThreshold?: number;    // Links-first阈值
  ambientPersonalVault?: boolean;   // Ambient模式
  recallSkillInlineMax?: number;    // Skill内联最大字符
  trajectories?: boolean;           // 启用trajectories
  // ... 更多配置
}
```

**配置来源**：
- `.pi-wiki/config.json`（per-vault）
- `.pi/task.json`（per-project）
- 环境变量
- 默认值

### 2.7 Before_Agent_Start的实现

**核心流程**：
```typescript
pi.on("before_agent_start", async (event, ctx) => {
  // 1. 检查是否应该激活wiki
  if (!wikiAppliesTo(ctx.cwd)) return;
  
  // 2. Topic推断（首次创建vault时）
  if (justCreated) {
    return injectTopicInference();
  }
  
  // 3. 自动搜索相关页面
  const results = await searchWikiHybrid(
    paths,
    event.prompt,  // 用户的prompt作为查询
    3,  // maxResults（少量，避免过载）
    5,  // minScore
    true,  // includePersonal
    { config }
  );
  
  // 4. 格式化为context
  const dynamicContext = formatRecallContext(results, linksFirst);
  
  // 5. 注入为tail message（保持prompt cache稳定）
  return buildAgentStartInjection(priorSystemPrompt, [dynamicContext]);
});
```

**关键特点**：
- 用户的prompt直接作为搜索查询
- 自动、透明、无需LLM调用工具
- 少量结果（3个）避免过载
- 结果作为tail message注入，不破坏prompt cache
- 显示状态："🧠 Wiki — recalled 3 pages"

---

## 三、我们的实现复盘

### 3.1 做对的地方 ✅

**1. 底层实现质量高**：
- parser.mjs：完整的frontmatter、标题、双链解析（10个测试通过）
- storage.mjs：原子写入、版本检查、路径安全（12个测试通过）
- builder.mjs：增量更新、图谱构建、进度回调（7个测试通过）
- tokenizer.mjs：2-gram + 拉丁词分词
- scorer.mjs：TF-IDF + 字段加权
- recall.mjs：查询→结果格式化
- 召回率100%（vs 阶段0基线93.3%）

**2. 测试覆盖完整**：
- 29个单元测试
- 7个集成测试
- 30个回归查询
- 测试驱动开发

**3. 性能优异**：
- 冷启动40ms（100文件）
- 增量更新4ms
- 远超要求（<60s）

**4. 文档完整**：
- README详细
- 验收报告规范
- 实施计划清晰

**5. 安全性考虑**：
- 路径穿越防护
- 不可信数据警告

**6. 最后的重构**：
- 使用TypeBox
- execute函数正确签名
- 返回格式符合规范
- 添加annotations、promptSnippet、promptGuidelines、namespace
- signal检查

### 3.2 重大偏离 ❌

**1. 最大遗漏：没有自动召回**

我们只实现了工具层（wiki_search、wiki_read），需要LLM显式调用。

zosmaai的核心价值是**before_agent_start hook的自动注入**：
- LLM不需要记得调用工具
- 相关知识自动注入
- 用户体验更流畅
- 减少token消耗

**这是最大的方向性错误！**

**2. 缺少Lifecycle Hooks**

我们的方案中完全没有提到lifecycle hooks，但这是Pi扩展的核心能力之一。

我们应该有：
- `session_start`：初始化
- `before_agent_start`：自动召回
- 可选：`tool_call`权限gate

**3. Context优化缺失**

我们总是返回excerpt（最多240字符），可能浪费context。

zosmaai有：
- Links-first mode（vault>50页时）
- 80字符snippet vs 完整preview
- 可配置阈值

**4. 缺少配置管理**

我们只有WIKI_HOME环境变量。

zosmaai有：
- Per-vault配置（.pi-wiki/config.json）
- Per-project配置（.pi/task.json）
- 丰富的配置选项

**5. 使用环境变量而非ctx.cwd**

我们用WIKI_HOME环境变量确定vault路径。

zosmaai用`ctx.cwd`自动检测：
- 更灵活（支持多项目）
- 不需要手动配置
- 自动适应项目切换

**6. 缺少优雅降级**

我们的索引不存在时虽然会自动重建，但如果重建失败会报错。

zosmaai有三层fallback：
- 无embeddings → 纯lexical
- 无embedder → 纯lexical
- Embedding失败 → 纯lexical

**7. 缺少状态反馈**

我们只有console.log。

zosmaai有：
- `ctx.ui.setStatus()`显示wiki状态
- `ctx.ui.notify()`通知用户
- 进度指示器

**8. 缺少Semantic Search**

我们只有lexical search（TF-IDF）。

zosmaai有：
- Hybrid search（lexical + semantic）
- Embeddings预计算
- 优雅降级（无embeddings时仍工作）

**9. 单vault限制**

我们只支持单个vault（WIKI_HOME指定）。

zosmaai支持：
- Personal vault + Project vault
- Ambient模式
- 多层知识体系

**10. 缺少高级功能**

zosmaai有：
- Auto-capture（自动捕获来源）
- Observe（观察和总结）
- Retro（回顾和更新）
- Trajectories（skill capture/distill/recall）
- Lint和health check

我们没有这些。

### 3.3 次要问题 ⚠️

**1. 缺少label字段**

虽然不是必需，但最佳实践是提供label用于UI显示。

**2. 没有自定义渲染**

我们可以通过`renderResult()`美化搜索结果，例如：
- 表格显示
- 高亮查询词
- 分级显示（title/tags/excerpt）

**3. 没有outputSchema**

虽然我们的工具返回文本，但可以添加`outputSchema`和`structuredContent`，让codemode脚本更容易使用。

**4. 没有用onUpdate**

索引构建可能需要时间，应该使用`onUpdate()`发送进度更新。

**5. 文本规范化太简单**

我们的规范化只是`toLowerCase() + replace()`。

zosmaai使用NFKC Unicode规范化，处理多语言和edge cases。

**6. 分词策略简化**

我们只有2-gram + 拉丁词整词。

zosmaai有overlapping bigrams/trigrams，保留完整查询，更适合多语言。

**7. 缺少dispatchReported模式**

长任务（索引重建）应该在后台运行，立即返回确认消息。

我们的索引重建会阻塞tool call。

**8. 错误处理不够详细**

我们返回简单的错误消息。

zosmaai使用diagnostics数组，提供详细的诊断信息。

---

## 四、方案需要的修改

### 4.1 架构层面的重大调整

**从"工具驱动"改为"自动注入+工具辅助"**：

**当前架构（工具驱动）**：
```
用户提问 → LLM思考 → 调用wiki_search → 返回结果 → LLM回答
```

**目标架构（自动注入+工具辅助）**：
```
用户提问 → [before_agent_start自动搜索并注入] → LLM直接用context回答
           ↓
           可选：LLM调用wiki_read获取完整页面
```

**优势**：
- LLM不需要记得调用工具
- 减少tool call（节省token）
- 用户体验更流畅
- 与zosmaai的核心价值对齐

### 4.2 实施计划的修改

**原计划（阶段1-5）**：
- 阶段1：索引与检索 ✅ 已完成（但不完整）
- 阶段2：双链与读取
- 阶段3：健康报告
- 阶段4：写入门槛
- 阶段5：提炼与双链

**新计划（阶段1.5+重构阶段2）**：

**阶段1.5：Before_Agent_Start自动召回**（新增，最重要）
- 实现`before_agent_start` hook
- 自动搜索相关页面（基于用户prompt）
- 注入为tail message
- Links-first mode（vault>50页时）
- 状态显示（ctx.ui.setStatus）

**阶段2：Context优化与配置**（重构）
- 改用ctx.cwd而非环境变量
- Per-vault配置管理
- Links-first mode实现
- 优雅降级机制
- 进度反馈（onUpdate）

**阶段3：高级搜索**（可选）
- Semantic search（embeddings）
- Hybrid search（lexical + semantic）
- 优雅降级（无embeddings时）

**阶段4：双vault支持**（可选）
- Personal vault + Project vault
- Ambient模式

**阶段5：高级功能**（可选）
- wiki_read工具（已有）
- 双链扩展（wiki_links）
- 健康检查（wiki_lint）

### 4.3 NFR（非功能需求）的更新

**性能要求（保持）**：
- ✅ p95 < 300 ms
- ✅ 冷启动 < 60 s

**新增要求**：
- **可靠性**：索引失败时优雅降级（不应该阻止recall）
- **Context效率**：Links-first mode，避免浪费context
- **用户体验**：状态显示、进度反馈、通知

### 4.4 验收标准的更新

**阶段1验收（当前）**：
- ✅ 索引构建/增量/重建
- ✅ 加权召回
- ✅ wiki_search工具
- ✅ wiki_read工具
- ⚠️ 环境变量配置（需要改为ctx.cwd）
- ✅ 召回率≥基线（100% > 93.3%）
- ✅ 性能达标

**新增验收标准（阶段1.5）**：
- ❌ before_agent_start hook实现
- ❌ 自动召回功能（不需要显式调用工具）
- ❌ Links-first mode（vault>50页）
- ❌ 状态显示（ctx.ui.setStatus）
- ❌ 使用ctx.cwd而非环境变量
- ❌ 优雅降级（索引失败时）

---

## 五、具体改进建议

### 5.1 立即需要做的（高优先级）

**1. 实现before_agent_start hook**（最重要）

```typescript
export default function (pi: ExtensionAPI) {
  pi.on("before_agent_start", async (event, ctx) => {
    // 检查vault是否存在
    const vaultPath = resolveVaultPath(ctx.cwd);
    if (!vaultPath) return;
    
    // 加载或构建索引
    let index;
    try {
      const loadResult = loadIndex(vaultPath);
      if (!loadResult.valid) {
        // 优雅降级：索引无效时尝试重建，失败则跳过
        try {
          index = buildAndSaveIndex(vaultPath);
        } catch {
          return;  // 静默失败，不阻止agent
        }
      } else {
        index = loadResult.index;
      }
    } catch {
      return;  // 优雅降级
    }
    
    // 自动搜索相关页面
    const results = await search(vaultPath, event.prompt, { limit: 3 });
    
    if (results.results.length === 0) return;
    
    // 决定是否使用links-first mode
    const pageCount = Object.keys(index.files).length;
    const linksFirst = pageCount > 50;
    
    // 格式化context
    let dynamicContext = `## Wiki Recall (${results.results.length} pages)\n\n`;
    
    for (const r of results.results) {
      if (linksFirst) {
        // Links-first: 只显示链接和简短snippet
        const snippet = r.excerpt.slice(0, 80);
        dynamicContext += `- [[${r.path}]]: ${r.title} — ${snippet}...\n`;
      } else {
        // Full preview
        dynamicContext += `### [[${r.path}]]: ${r.title}\n\n${r.excerpt}\n\n`;
      }
    }
    
    // 显示状态
    if (ctx.hasUI) {
      ctx.ui.setStatus(
        "wiki",
        `🧠 Wiki — recalled ${results.results.length} page(s)`
      );
    }
    
    // 注入为tail message（保持prompt cache稳定）
    return {
      message: {
        role: "user",
        content: dynamicContext
      }
    };
  });
  
  // 工具注册...
}
```

**2. 改用ctx.cwd而非环境变量**

```typescript
// 当前（错误）
const vaultPath = params.vault || process.env.WIKI_HOME;

// 修改为（正确）
const vaultPath = params.vault || resolveVaultPath(ctx.cwd);

// 辅助函数
function resolveVaultPath(cwd: string | undefined): string | null {
  if (!cwd) return null;
  
  // 检查当前目录是否是vault
  if (existsSync(join(cwd, '.pi-wiki'))) {
    return cwd;
  }
  
  // 检查父目录
  let current = cwd;
  while (current !== '/') {
    if (existsSync(join(current, '.pi-wiki'))) {
      return current;
    }
    current = dirname(current);
  }
  
  return null;
}
```

**3. 实现Links-First Mode**

```typescript
async execute(toolCallId, params, signal, onUpdate, ctx) {
  const vaultPath = resolveVaultPath(ctx.cwd);
  const result = await search(vaultPath, params.query, { limit: params.limit });
  
  // 决定是否使用links-first
  const index = loadIndex(vaultPath).index;
  const pageCount = Object.keys(index.files).length;
  const linksFirst = pageCount > 50 || params.limit > 10;
  
  let output = `查询: ${params.query}\n匹配: ${result.totalMatches}个页面\n\n`;
  
  for (const r of result.results) {
    if (linksFirst) {
      // 紧凑模式：80字符snippet
      const snippet = r.excerpt.slice(0, 80).replace(/\s+/g, ' ');
      output += `${r.title} (${r.path})\n  ${snippet}...\n\n`;
    } else {
      // 完整模式：240字符excerpt
      output += `### ${r.title}\n路径: ${r.path}\n${r.excerpt}\n\n`;
    }
  }
  
  if (linksFirst) {
    output += `\n💡 使用wiki_read读取完整内容`;
  }
  
  return {
    content: [{ type: "text", text: output }],
    details: {
      query: params.query,
      totalMatches: result.totalMatches,
      returned: result.results.length,
      linksFirst
    }
  };
}
```

**4. 添加优雅降级**

```typescript
async function searchWithFallback(vaultPath: string, query: string, options: any) {
  try {
    // 尝试使用索引搜索
    const result = await search(vaultPath, query, options);
    return result;
  } catch (error) {
    // 优雅降级：简单的文件名匹配
    console.warn(`[wiki] Index search failed, using filename fallback: ${error.message}`);
    
    const files = walkVault(vaultPath);
    const matches = files.filter(f => 
      f.relativePath.toLowerCase().includes(query.toLowerCase())
    );
    
    return {
      results: matches.slice(0, options.limit || 10).map(f => ({
        path: f.relativePath,
        title: basename(f.relativePath, '.md'),
        excerpt: '(No index available)',
        score: 1,
        tags: [],
        inboundLinks: 0,
        linksOut: 0
      })),
      query,
      totalMatches: matches.length,
      vault: vaultPath
    };
  }
}
```

**5. 添加状态反馈**

```typescript
// 在索引构建时
if (ctx?.hasUI) {
  ctx.ui.setStatus("wiki", "🔨 Building index...");
  
  onUpdate?.({
    content: [{ type: "text", text: `Building index... ${processed}/${total}` }],
    details: { progress: processed / total }
  });
}

// 完成后
if (ctx?.hasUI) {
  ctx.ui.setStatus("wiki", `✓ Index ready (${total} files)`);
}
```

### 5.2 短期改进（中优先级）

**1. 添加label字段**

```typescript
pi.registerTool({
  name: 'wiki_search',
  label: 'Wiki Search',  // ← 添加这个
  description: '...',
  // ...
});
```

**2. 改进文本规范化**

```typescript
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKC")  // Unicode规范化
    .replace(/[-_./\\]+/g, " ")  // 连字符等→空格
    .replace(/[\p{P}\p{S}]+/gu, " ")  // 移除标点
    .replace(/\s+/g, " ")
    .trim();
}
```

**3. 为details定义TypeScript接口**

```typescript
interface WikiSearchDetails {
  query: string;
  totalMatches: number;
  returned: number;
  vault: string;
  linksFirst?: boolean;
}

// 在execute中
details: {
  query: params.query,
  totalMatches: result.totalMatches,
  returned: result.results.length,
  vault: vaultPath,
  linksFirst
} satisfies WikiSearchDetails,
```

**4. 添加dispatchReported模式**（索引重建）

```typescript
// 立即返回，后台执行
return {
  content: [{
    type: "text",
    text: "🔨 Index rebuild started in background — results will be posted with your next message"
  }],
  details: { started: true }
};

// 在background runtime中执行实际工作
runtime.dispatch(async () => {
  const result = buildAndSaveIndex(vaultPath);
  // 报告完成
  runtime.report(`✓ Index rebuilt: ${Object.keys(result.files).length} files`);
});
```

**5. 改进错误消息**

```typescript
// 当前
return {
  content: [{ type: "text", text: `搜索失败: ${error.message}` }],
  details: { error: error.message },
  isError: true
};

// 改进
return {
  content: [{
    type: "text",
    text: [
      `❌ 搜索失败`,
      ``,
      `**错误**: ${error.message}`,
      ``,
      `**解决方法**:`,
      `1. 检查vault路径: ${vaultPath}`,
      `2. 尝试重建索引`,
      `3. 检查.pi-wiki/索引文件是否存在`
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

### 5.3 长期改进（低优先级）

**1. Semantic Search**

- 实现embeddings生成（使用OpenAI API或本地模型）
- 预计算页面embeddings
- 实现hybrid search（lexical + semantic）
- 优雅降级（无embeddings时）

**2. 自定义渲染**

```typescript
renderResult(result, options, theme) {
  const details = result.details as WikiSearchDetails;
  
  // 表格显示搜索结果
  const table = new Table(...);
  for (const r of details.results) {
    table.addRow([r.title, r.path, r.score]);
  }
  
  return table;
}
```

**3. Multi-Vault Support**

- Personal vault（~/.pi/wiki/）
- Project vault（项目根目录）
- Ambient模式配置

**4. Configuration Management**

- Per-vault配置（.pi-wiki/config.json）
- Per-project配置（.pi/task.json）
- 配置选项：
  - `semanticWeight`
  - `recallLinksThreshold`
  - `ambientPersonalVault`

**5. 高级功能**

- wiki_lint：健康检查
- wiki_observe：观察和总结
- wiki_retro：回顾和更新
- Auto-capture：自动捕获来源

---

## 六、关键教训

### 6.1 先读文档，再写代码

**我们的错误**：
- 直接开始编码，基于自己的假设
- 没有先研究Pi的扩展规范
- 没有参考成熟项目的实现

**正确做法**：
1. 先读官方文档（extensions.md）
2. 看示例代码（examples/extensions/）
3. 研究参考项目（zosmaai/pi-llm-wiki）
4. 设计架构
5. 实现和测试

### 6.2 理解核心价值，而非表面功能

**我们的误解**：
- 认为核心是"搜索工具"
- 实现了wiki_search和wiki_read工具
- 忽略了自动召回的价值

**zosmaai的核心价值**：
- **不是**wiki_search工具（它其实很简单）
- **而是**before_agent_start的自动注入
- LLM不需要记得调用工具
- 知识自动、透明地注入

**教训**：理解"为什么"比"是什么"更重要。

### 6.3 Production-Ready意味着优雅降级

**关键原则**：
> "Network/embedding failure must never break recall"

**zosmaai的做法**：
- 三层fallback（无embeddings → 无embedder → 失败）
- 静默降级，不阻止agent
- 保持核心功能（lexical search）始终可用

**我们应该学习**：
- 任何外部依赖（LLM、网络、文件系统）都可能失败
- 设计多层fallback
- 核心功能应该离线可用

### 6.4 Context Window是宝贵资源

**Links-First Mode的智慧**：
- 不要一次性内联所有内容
- 提供足够信息让LLM决定
- 按需展开（expand on demand）

**应用**：
- Vault>50页时使用links-first
- 80字符snippet vs 240字符excerpt
- 提示用户使用wiki_read

### 6.5 用户体验=状态反馈+进度显示

**zosmaai的做法**：
- `ctx.ui.setStatus()`显示wiki状态
- `ctx.ui.notify()`通知完成
- `onUpdate()`发送进度

**我们的缺失**：
- 只有console.log（用户看不到）
- 没有状态显示
- 没有进度反馈

**改进**：
- 索引构建：显示进度
- 搜索：显示召回页面数
- 完成：通知用户

### 6.6 配置大于约定

**zosmaai的做法**：
- 丰富的配置选项
- 合理的默认值
- Per-vault和per-project配置

**我们的缺失**：
- 只有WIKI_HOME环境变量
- 行为硬编码
- 不灵活

**改进**：
- 支持配置文件（.pi-wiki/config.json）
- 提供配置选项（links-first阈值、语义权重等）
- 保持默认值合理

### 6.7 Lifecycle Hooks是扩展的灵魂

**before_agent_start的价值**：
- 自动化（不需要LLM调用工具）
- 透明（用户无感知）
- 高效（减少tool call）

**我们的遗漏**：
- 完全没有用lifecycle hooks
- 只实现了工具层

**教训**：
- 工具层是"被动"的（需要LLM调用）
- Lifecycle hooks是"主动"的（自动执行）
- 两者结合才是完整的扩展

### 6.8 测试底层，但也要测试集成

**我们的测试**：
- 底层逻辑测试完整（parser、storage、builder、recall）
- 召回率100%

**我们缺少的**：
- 工具在Pi中的实际运行测试
- Before_agent_start的端到端测试
- 多种failure模式的测试

**教训**：
- 单元测试保证组件正确
- 集成测试保证系统正确
- 端到端测试保证用户体验正确

---

## 七、下一步行动

### 7.1 立即行动（今天/本周）

**1. 暂停阶段2，回到阶段1.5**
- 不要继续实现双链（阶段2）
- 先修复方向性问题（before_agent_start）

**2. 实现before_agent_start hook**
- 这是最重要的缺失功能
- 参考上面的实现建议
- 测试自动召回是否工作

**3. 改用ctx.cwd**
- 移除WIKI_HOME依赖
- 实现resolveVaultPath()
- 支持vault自动检测

**4. 实现Links-First Mode**
- 判断vault大小
- 返回紧凑或完整结果
- 添加提示

**5. 添加状态反馈**
- 使用ctx.ui.setStatus()
- 显示召回页面数
- 索引构建进度

**6. 实际测试**
- 在Pi中加载扩展
- 测试自动召回
- 测试工具调用
- 测试各种failure模式

### 7.2 短期计划（本月）

**1. 完成阶段1.5验收**
- 所有改进实施完成
- 自动召回工作正常
- 通过端到端测试

**2. 更新文档**
- 更新README（说明自动召回）
- 更新验收报告（新标准）
- 添加"教训学习"章节

**3. 清理代码**
- 删除冗余的tools/目录文件
- 统一代码风格
- 添加详细注释

**4. 性能测试**
- 测试自动召回的响应时间
- 测试大vault的性能
- 优化瓶颈

### 7.3 中期计划（未来1-2个月）

**1. Semantic Search（可选）**
- 评估是否需要
- 实现embeddings
- Hybrid search
- 优雅降级

**2. Multi-Vault Support（可选）**
- Personal vault
- Project vault
- Ambient模式

**3. Configuration Management**
- Per-vault配置
- 配置选项
- 默认值

**4. 高级功能（可选）**
- wiki_lint（健康检查）
- 其他高级工具

### 7.4 重新评估阶段2-5

**当前计划需要调整**：
- 阶段2（双链与读取）：保留wiki_read，双链功能降低优先级
- 阶段3（健康报告）：可选
- 阶段4（写入门槛）：低优先级
- 阶段5（提炼与双链）：低优先级

**新优先级**：
1. 阶段1.5：Before_agent_start自动召回 ⭐⭐⭐⭐⭐
2. 阶段2：Context优化与配置 ⭐⭐⭐⭐
3. 阶段3：Semantic search（可选） ⭐⭐⭐
4. 阶段4：Multi-vault（可选） ⭐⭐
5. 阶段5：高级功能（可选） ⭐

---

## 八、总结

### 8.1 发现

**最大发现**：
- 我们的核心价值定位错误：应该是"自动注入"而非"搜索工具"
- Before_agent_start hook是Pi扩展的灵魂，我们完全遗漏了
- Production-ready意味着优雅降级、配置管理、状态反馈

**次要发现**：
- 应该用ctx.cwd而非环境变量
- Context优化（links-first mode）很重要
- Semantic search不是必需的，但很有价值
- 文本处理需要更健壮（NFKC规范化）

### 8.2 行动

**立即**：
1. 实现before_agent_start hook
2. 改用ctx.cwd
3. 实现links-first mode
4. 添加状态反馈
5. 实际测试

**短期**：
1. 完成阶段1.5验收
2. 更新文档
3. 清理代码
4. 性能测试

**中期**：
1. Semantic search（可选）
2. Multi-vault（可选）
3. Configuration management
4. 高级功能（可选）

### 8.3 验收

**新的阶段1验收标准**：
- ✅ 底层实现（已完成）
- ❌ Before_agent_start自动召回
- ❌ 使用ctx.cwd
- ❌ Links-first mode
- ❌ 状态反馈
- ❌ 优雅降级
- ❌ 端到端测试

**通过标准**：
- 自动召回工作正常（不需要显式调用工具）
- 大vault使用links-first mode
- 各种failure模式优雅降级
- 用户看到状态反馈

---

**结论**：我们的底层实现质量高，但方向偏离。需要立即调整，实现before_agent_start hook，从"工具驱动"转向"自动注入+工具辅助"架构。这是一个重大的方向性修正，但底层代码可以复用，不需要从头开始。

