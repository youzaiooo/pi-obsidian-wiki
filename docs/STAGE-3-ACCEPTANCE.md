# Phase 3 验收：单库只读诊断与显式词法维护

以 [Phase 1](STAGE-1-ACCEPTANCE.md#pi-160-复验)、[Phase 2](STAGE-2-ACCEPTANCE.md) 为基线。参照固定上游 `pi-llm-wiki@bc7b2ce` 的 `docs/api.md` 与 `extensions/llm-wiki/lib/tools.ts`，但本项目 `wiki_reindex` 是**当前可信单库的本地词法快照维护**，绝非上游 QMD 重建，也不与 `wiki_reindex_embeddings`（语义向量回填）混淆。

## 工具契约

| 工具 | 行为 |
| --- | --- |
| `wiki_status` | 无参数；先检查 Pi 项目可信度，再选择当前 Vault；只检查保存的快照，不遍历笔记、不刷新索引、不探测网络。 |
| `wiki_lint` | 无参数；异步、内存扫描、只读；使用受限安全读取与显式预算，取消、权限或范围改变不返回部分报告。 |
| `wiki_reindex` | 接受 `{ force?: boolean }`，由 Pi 信任门控选择最近 `.pi-wiki/`。显式扫描当前 Vault、应用配置排除；缺失/无效快照完整建索引，有效快照增量复用 `sameFile` 项、重解析变化项并移除已不存在/排除项。仅该显式维护绕过 `index.autoRebuild=false`；搜索及自动召回未改变。force 仅强制解析目标词法项，不清理任何旁车。 |
| `wiki_reindex_embeddings` | 原有独立工具及授权/向量发送契约不变；词法 force 不运行此流程。 |

重建过程按目录批次/页面批次让出事件循环并逐步检验 signal，工具 update 显示扫描、索引及发布阶段和计数。页数为 5,000、总 Markdown 64 MiB、单页 4 MiB、目录 20,000、枚举条目 100,000 的预算；任一超限失败，不发布部分结果。失败或取消返回非成功状态。构建先在内存完成，再通过现有 `writeIndex` 同目录临时文件 `wx`、写入及 rename 原子替换；不先删旧快照、不声称跨进程锁，读取者看到完整旧或新文件。发布失败旧文件完整保留。不可避免的边界：单次同步页面读取/解析和 JSON 序列化不可中断；原子 rename 不承诺断电持久性。缓存路径沿用 `<agentDir>/extension-data/pi-obsidian-wiki/index/<vault-hash>/index.json`，并应用现有 agent/vault 隔离和重定向拒绝。

## 原项目边界

不改笔记/config，不访问网络/凭据，不新建个人 Vault 定路径；不引入 QMD、多库、自动混合召回、`wiki_ensure`/capture/ingest。词法构建保留既有库根遍历语义（包含嵌套 Vault 页面；诊断 lint 则跳过子库）。`force` 不删除语义索引。状态与结果是本地快照信息，不保证扫描期间的文件系统全局原子视图。

## 验收方法与结果

- 合成单测：成功增量、force 重解析、损坏快照修复；旧快照遇读取/页大小上限/取消/原子发布错误字节不变；旁车保留；缓存 agent/vault 隔离。另覆盖已有 builder、storage、lint 测试。
- Pi 1.6.0 真实 Resource Loader / SDK 会话、临时合成 Vault、假模型；所有网络入口严格阻断。测试显式工具、授权门控、取消及既有工具零网络回归。
- 依照 `pi-extension-dev-skill` 核对目标 `/home/hermes/.pi/agent/install/releases/1.6.0/...` 的包清单、docs、声明和实现；Pi 1.6.0 唯一支持版本。按 `pi-runtime-layout` §6 区分 CLI 进程 agentDir 与 SDK 显式 agentDir；路径隔离不等于 OS 沙箱。
- 强制命令：`CI=1 npm_config_offline=true npm_config_update_notifier=false npm test`、`CI=1 npm_config_offline=true npm_config_update_notifier=false npm run test:pi -- /home/hermes/.pi/agent/install/releases/1.6.0/node_modules/@earendil-works/pi-coding-agent`、`git diff --check`。词法回归仅能在隔离夹具副本运行，勿写原夹具。

## 剩余差距

工具扫描是异步可取消，但目录枚举同步区段、单页同步读取/解析及最终序列化期间不能实时打断。快照发布原子替换不构成多写者协调锁；不宣称跨进程锁、文件系统级快照或断电保证。PI 1.6.0 测试只证明受控宿主和合成数据行为，不证明更高版本兼容或真实用户数据。
