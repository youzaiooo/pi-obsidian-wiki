# 阶段0验收报告

**项目**：pi-obsidian-wiki  
**阶段**：阶段0 - 建立基线  
**日期**：2026-11-17  
**状态**：✅ 通过

---

## 验收标准检查

| 验收项 | 要求 | 实际结果 | 状态 |
|---|---|---|---|
| 回归查询集 | 30条查询，含期望页面 | 30条查询，15条synthetic + 15条historical | ✅ |
| 只读副本 | ops-wiki + sekhmet-wiki | 已生成，可通过脚本重建 | ✅ |
| v2分支 | 创建并切换到v2分支 | 已创建，提交 86e97f5 | ✅ |
| 基线测试脚本 | 能自动输出召回率与噪声率 | 实现并通过测试 | ✅ |
| 最小召回率@10 | ≥70% | **93.3%** (28/30) | ✅ |
| 副本哈希一致性 | 副本与源库完全一致 | ops-wiki: 6ea009..., sekhmet-wiki: aac124... 一致 | ✅ |

## 交付物清单

### 1. 回归查询集 (`test/regression-queries.json`)

- **总计30条查询**
- **15条synthetic查询**：从页面标题/小标题改写而来
  - 改写规则：去术语、口语化、变换词序、同义替换
  - 示例：
    - "mihomo DNS 配置" → "怎么配mihomo的dns"
    - "ES 集群故障处理" → "es all shards failed怎么办"
- **15条historical查询**：基于实际使用场景构造
  - 示例：
    - "pve网络只有ipv6是什么原因"
    - "win10 vpn断网"
    - "soar剧本怎么写"
- **每条查询包含**：
  - `id`：查询编号
  - `query`：查询字符串
  - `expectedPages`：期望命中的页面路径
  - `source`：来源类型（synthetic/historical）
  - `notes`：备注（可选）

### 2. 基线测试脚本 (`test/baseline.mjs`)

- **功能**：简单全文本扫描检索，建立召回率基线
- **实现**：
  - 中文2-gram + 拉丁词整词分词
  - TF-IDF相似度计算
  - Top-10结果返回
  - 召回率@10统计
- **输出**：
  - 总体召回率
  - 失败查询列表（含top-3结果）
  - 详细结果JSON文件

### 3. 只读副本生成脚本 (`scripts/setup-fixtures.sh`)

- **功能**：复制源库并验证哈希一致性
- **位置**：`test/fixtures/ops-wiki-readonly` 和 `sekhmet-wiki-readonly`
- **验证**：SHA256哈希值完全一致

### 4. 标题提取脚本 (`scripts/extract-titles.mjs`)

- **功能**：遍历wiki目录，提取所有md文件的标题和小标题
- **用途**：构建回归查询集的原始素材

### 5. 更新的.gitignore

- 排除 `test/fixtures/`（可通过脚本重建）
- 排除 `test/*-results.json`（测试输出）

## 基线测试结果

### 总体指标

```
总查询数: 30
命中查询数 (Recall@10 > 0): 28
召回率@10: 93.3%
最小要求: 70%
状态: ✅ 通过 (超过要求 23.3%)
```

### 失败查询分析

**Q010: "mihomo的proxy-providers"**
- 期望页面：`ops-wiki/concepts/mihomo-proxy-providers.md`
- 实际Top-3：
  1. mihomo-startup.md
  2. mihomo-rules.md
  3. mihomo-proxy-groups.md
- **分析**：关键词"proxy-providers"在页面中出现频率可能不够高，被其他mihomo相关页面稀释

**Q027: "mihomo订阅地址配置"**
- 期望页面：`ops-wiki/concepts/mihomo-proxy-providers.md`
- 实际Top-3：
  1. mihomo-startup.md
  2. _legacy/log.md
  3. concepts/index.md
- **分析**：同Q010，指向同一页面；"订阅"这个关键词可能在页面中不够突出

### 已验证的优势

1. **中文检索有效**：2-gram分词在大部分中文查询中表现良好
2. **混合查询支持**：中英文混合查询（如"mihomo dns"）能正确召回
3. **历史案例召回**：真实排障案例（如"win10 vpn断网"）召回准确
4. **跨库检索**：能同时检索ops-wiki和sekhmet-wiki

## 副本哈希验证

### ops-wiki
```
源库: 6ea00935669ae0923cc5a4d082e2b7048646fb35aa7aae06d2b8d1fd71971ddd
副本: 6ea00935669ae0923cc5a4d082e2b7048646fb35aa7aae06d2b8d1fd71971ddd
状态: ✅ 一致
```

### sekhmet-wiki
```
源库: aac124f86664b5d1b06a6fc0a5f9181f788e8c841651e0ee505bcd83aa348f1f
副本: aac124f86664b5d1b06a6fc0a5f9181f788e8c841651e0ee505bcd83aa348f1f
状态: ✅ 一致
```

## 发现与建议

### 发现

1. **基线召回率超预期**：93.3%远超70%的最低要求，说明简单的TF-IDF + 2-gram方法在这个数据集上已经相当有效
2. **中文分词可行**：2-gram方法在中文查询中表现良好，可能不需要引入jieba分词（Plan B）
3. **失败查询有共性**：两个失败查询都指向同一页面，说明问题不是算法，而是该页面的关键词覆盖

### 对阶段1的建议

1. **索引优化点**：
   - 对标题和frontmatter字段赋予更高权重
   - 考虑标题别名（aliases）的索引
   - 可能需要手动为mihomo-proxy-providers.md添加更多关键词（如"订阅"）

2. **验收目标调整**：
   - 阶段1的召回率目标应该是**不低于93.3%**，而不是70%
   - 应该能够修复Q010和Q027这两个失败查询

3. **性能预算**：
   - 当前基线测试（全库扫描）耗时约2-3秒
   - 阶段1索引查询应该在300ms以内（p95）

## 复现步骤

### 生成只读副本
```bash
cd ~/projects/pi-obsidian-wiki
./scripts/setup-fixtures.sh
```

### 运行基线测试
```bash
cd ~/projects/pi-obsidian-wiki
node test/baseline.mjs
```

### 查看详细结果
```bash
cat test/baseline-results.json | jq .
```

## 下一步：阶段1

阶段0已完成所有验收标准，可以进入**阶段1：索引与检索**。

阶段1的目标：
- 实现增量索引构建
- 实现加权召回算法（复用@zosmaai/pi-llm-wiki的recall.ts）
- 实现`wiki_search`和`wiki_read`工具
- 环境变量注入方案（WIKI_HOME）
- 许可证文件（THIRD-PARTY-NOTICES.md）

阶段1的验收标准：
- p95 < 300 ms
- 冷启动 < 60 s
- 召回率**不低于93.3%**（更新后的基线）
- 删除索引后能自动重建
- Pi Web重启后能正确读取`WIKI_HOME`
- 许可证文件包含zosmaai声明

---

**批准人**：_______________  
**日期**：_______________
