# 手动测试指南

> **历史手册：以下步骤仅适用于 Pi 1.5.2 时代，不要照旧路径安装或操作。** Pi 1.6.0 的加载方式、索引位置和自动化验证命令见 [README](../README.md)，已复验的行为见 [Phase 1 验收记录](STAGE-1-ACCEPTANCE.md#pi-160-复验)。下列 `~/.pi/extensions` 安装步骤和 `.pi-wiki/index.json` 索引路径均已过时；不要按这些步骤安装扩展、查找或删除索引。

---

## 前置准备

### 1. 准备测试vault

```bash
# 创建测试vault
mkdir -p /tmp/test-vault/.pi-wiki
cd /tmp/test-vault

# 创建一些测试页面
cat > test-page-1.md << 'EOF'
---
title: Test Page 1
tags: [test, example]
---

# Test Page 1

This is a test page about **testing** the wiki extension.

Key features:
- Auto-recall
- Vault detection
- Links-first mode
EOF

cat > test-page-2.md << 'EOF'
---
title: Test Page 2
tags: [test, demo]
---

# Test Page 2

Another test page with similar content for **testing** purposes.

This page links to [[test-page-1]].
EOF

cat > unrelated.md << 'EOF'
# Unrelated Page

This page has nothing to do with testing.
It's about something completely different.
EOF
```

### 2. 安装扩展到Pi（Pi 1.5.2 历史步骤；勿照做）

```bash
# 方法1：符号链接（推荐）
ln -s /path/to/pi-obsidian-wiki ~/.pi/extensions/pi-obsidian-wiki

# 方法2：复制
cp -r /path/to/pi-obsidian-wiki ~/.pi/extensions/

# 验证
ls -la ~/.pi/extensions/pi-obsidian-wiki/
```

---

## 测试场景

### 场景1：Auto-Recall（核心功能）

**目的**：验证before_agent_start hook自动注入相关知识

**步骤**：
1. 进入测试vault：
   ```bash
   cd /tmp/test-vault
   pi
   ```

2. 查看扩展加载日志（启动时）：
   ```
   期望看到：
   [pi-obsidian-wiki] ✓ Extension loaded
   [pi-obsidian-wiki]   - Auto-recall: enabled (before_agent_start)
   [pi-obsidian-wiki]   - Tools: wiki_search, wiki_read
   [pi-obsidian-wiki]   - Vault detection: automatic (ctx.cwd)
   ```

3. 提问触发auto-recall：
   ```
   > 告诉我关于testing的信息
   ```

4. **验证点**：
   - [ ] 回答前应该看到Wiki Recall section
   - [ ] 显示"Wiki Recall (X pages)"
   - [ ] 列出相关页面（test-page-1、test-page-2）
   - [ ] 不应该包含unrelated.md
   - [ ] Status bar显示"🧠 Wiki — recalled 2 page(s)"

**期望输出示例**：
```markdown
## Wiki Recall (2 pages)

### 1. [[test-page-1.md]]: Test Page 1

This is a test page about **testing** the wiki extension.

Key features:
- Auto-recall
- Vault detection
...

### 2. [[test-page-2.md]]: Test Page 2

Another test page with similar content for **testing** purposes...
```

**成功标准**：
- ✅ Auto-recall自动触发（无需调用工具）
- ✅ 相关页面正确召回
- ✅ 不相关页面未召回
- ✅ Status显示正确

---

### 场景2：Links-First Mode

**目的**：验证大vault使用紧凑模式

**步骤**：
1. 创建大vault（>50页）：
   ```bash
   cd /tmp/large-vault
   mkdir .pi-wiki
   
   # 创建100个页面
   for i in {1..100}; do
     echo "# Page $i\n\nContent about topic $i" > "page-$i.md"
   done
   
   # 创建一个关键页面
   echo "# Important Page\n\nThis is an **important** page." > important.md
   ```

2. 在Pi中测试：
   ```bash
   cd /tmp/large-vault
   pi
   
   > 告诉我关于important的信息
   ```

3. **验证点**：
   - [ ] 使用links-first格式（紧凑）
   - [ ] 只显示链接+80字符snippet
   - [ ] 不显示完整excerpt
   - [ ] 提示"💡 Use wiki_read for full content"

**期望输出示例**：
```markdown
## Wiki Recall (3 pages)

- [[important.md]]: Important Page — This is an **important** page.
- [[page-42.md]]: Page 42 — Content about topic 42
- [[page-17.md]]: Page 17 — Content about topic 17

💡 Use wiki_read for full content
```

**成功标准**：
- ✅ 自动切换到links-first mode
- ✅ 格式紧凑（80字符snippet）
- ✅ 有提示信息

---

### 场景3：工具调用（显式搜索）

**目的**：验证wiki_search和wiki_read工具可用

**步骤**：
1. 在Pi中查看可用工具：
   ```
   > /tools
   ```
   
   应该看到：
   ```
   wiki_search - 搜索wiki知识库
   wiki_read - 读取wiki页面的完整内容
   ```

2. 显式调用wiki_search：
   ```
   > 使用wiki_search搜索"test"
   ```

3. **验证点**：
   - [ ] 工具正确调用
   - [ ] 返回搜索结果
   - [ ] 格式正确

4. 调用wiki_read：
   ```
   > 使用wiki_read读取"test-page-1.md"
   ```

5. **验证点**：
   - [ ] 返回完整页面内容
   - [ ] 包含frontmatter和正文

**成功标准**：
- ✅ 工具可见且可调用
- ✅ 返回正确结果
- ✅ 错误处理友好

---

### 场景4：Vault自动检测

**目的**：验证ctx.cwd自动检测vault

**步骤**：
1. 从子目录启动：
   ```bash
   cd /tmp/test-vault
   mkdir -p subdir/deep
   cd subdir/deep
   pi
   
   > 告诉我关于testing的信息
   ```

2. **验证点**：
   - [ ] 仍然能检测到vault（向上查找.pi-wiki/）
   - [ ] Auto-recall正常工作

3. 从非vault目录启动：
   ```bash
   cd /tmp
   pi
   
   > 告诉我关于testing的信息
   ```

4. **验证点**：
   - [ ] 没有Wiki Recall（静默跳过）
   - [ ] 没有错误（不阻止对话）

**成功标准**：
- ✅ 子目录中检测vault
- ✅ 非vault目录静默跳过
- ✅ 不需要环境变量

---

### 场景5：配置管理

**目的**：验证per-vault配置工作

**步骤**：
1. 创建配置文件：
   ```bash
   cd /tmp/test-vault
   cat > .pi-wiki/config.json << 'EOF'
   {
     "version": "1.0",
     "recall": {
       "enabled": true,
       "maxResults": 1,
       "minScore": 5,
       "linksFirstThreshold": 10
     }
   }
   EOF
   ```

2. 测试配置生效：
   ```bash
   pi
   
   > 告诉我关于testing的信息
   ```

3. **验证点**：
   - [ ] 只召回1个页面（maxResults: 1）
   - [ ] Links-first在小vault也触发（threshold: 10）

4. 测试禁用auto-recall：
   ```json
   {
     "recall": {
       "enabled": false
     }
   }
   ```

5. **验证点**：
   - [ ] 没有Wiki Recall
   - [ ] 工具仍然可用

**成功标准**：
- ✅ 配置正确加载
- ✅ 选项生效
- ✅ 部分配置正确合并

---

### 场景6：优雅降级（Pi 1.5.2 历史步骤；勿操作当前库内索引）

> **旧路径警告**：本节的 `.pi-wiki/index.json` 删除操作只适用于 Pi 1.5.2 历史布局。当前索引位于 agent 私有目录；不要在真实 Vault 中执行此旧命令，当前验证流程见 [README](../README.md#索引缓存)。

**目的**：验证failure不阻止对话

**步骤**：
1. 删除索引（模拟索引损坏）：
   ```bash
   cd /tmp/test-vault
   rm .pi-wiki/index.json
   pi
   
   > 告诉我关于testing的信息
   ```

2. **验证点**：
   - [ ] 索引自动重建
   - [ ] Auto-recall正常工作
   - [ ] 或者静默跳过（如果autoRebuild: false）

3. 损坏配置文件：
   ```bash
   echo "{invalid json}" > .pi-wiki/config.json
   pi
   
   > 告诉我关于testing的信息
   ```

4. **验证点**：
   - [ ] 看到警告："Config load failed"
   - [ ] 使用默认配置
   - [ ] 对话继续

**成功标准**：
- ✅ 任何failure都不阻止对话
- ✅ 适当的fallback
- ✅ 友好的错误消息

---

### 场景7：性能测试

**目的**：验证性能达标

**步骤**：
1. 创建中等大小vault（100页）
2. 测量响应时间：
   ```bash
   time pi -p "告诉我关于testing的信息"
   ```

3. **验证点**：
   - [ ] Auto-recall < 300ms（p95）
   - [ ] 总响应时间合理

**成功标准**：
- ✅ p95 < 300ms（auto-recall）
- ✅ 无明显延迟

---

## 故障排查

### 问题1：扩展未加载

**症状**：启动时没有看到`[pi-obsidian-wiki]`日志

**排查**：
```bash
# 1. 检查扩展目录
ls -la ~/.pi/extensions/pi-obsidian-wiki/

# 2. 检查src/index.ts存在
ls -la ~/.pi/extensions/pi-obsidian-wiki/src/index.ts

# 3. 查看Pi日志
pi --verbose
```

**解决**：
- 确保符号链接或复制正确
- 确保src/index.ts是正确的v3版本

### 问题2：Auto-recall不工作

> **历史路径警告**：本节 `ls/rm .pi-wiki/index.json` 仅对应旧版索引路径；当前索引位于 agent 私有目录，详见 [README 索引缓存](../README.md#索引缓存)。不要删除库内路径来排障。

**症状**：没有Wiki Recall出现

**排查**：
```bash
# 1. 确认.pi-wiki/存在
ls -la .pi-wiki/

# 2. 检查配置
cat .pi-wiki/config.json

# 3. 查看索引
ls -la .pi-wiki/index.json
```

**解决**：
- 创建.pi-wiki/目录
- 确认recall.enabled: true
- 删除index.json让它重建

### 问题3：工具不可用

**症状**：/tools中看不到wiki_search

**排查**：
```bash
# 检查Pi版本
pi --version

# 查看可用工具
pi -c "/tools"
```

**解决**：
- 确保Pi版本>=要求版本
- 重启Pi
- 检查扩展加载日志

---

## 测试检查清单

完成后，所有项应该打勾：

### 核心功能
- [ ] Auto-recall自动触发（场景1）
- [ ] 相关页面正确召回
- [ ] Status正确显示
- [ ] Links-first mode正确触发（场景2）
- [ ] wiki_search工具可用（场景3）
- [ ] wiki_read工具可用（场景3）

### Vault检测
- [ ] 当前目录检测vault
- [ ] 子目录检测vault（场景4）
- [ ] 非vault目录静默跳过

### 配置管理
- [ ] 配置正确加载（场景5）
- [ ] 部分配置合并正确
- [ ] 禁用auto-recall工作

### 优雅降级
- [ ] 索引损坏自动重建（场景6）
- [ ] 配置损坏使用默认值
- [ ] 所有failure不阻止对话

### 性能
- [ ] Auto-recall < 300ms（场景7）
- [ ] 无明显延迟

---

## 报告问题

如果发现问题，请提供：
1. Pi版本
2. Node.js版本
3. 操作系统
4. 完整错误日志
5. 复现步骤
6. 期望行为 vs 实际行为

---

**最后更新**：2026-11-17  
**版本**：v3 Phase 1
