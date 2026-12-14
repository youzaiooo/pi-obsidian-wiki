# 个人 Vault 搜索范围

当前默认行为仍是只搜索 `ctx.cwd` 向上发现且 Pi 已确认可信的项目 Vault。需要共享个人来源时，项目所有者可在该项目 `.pi-wiki/config.json` 中显式添加：

```json
{ "personalVault": true }
```

项目配置中的布尔值只表示选择一个已由当前 agent 操作者 allowlist 的来源，不能指定本机路径或授予访问权限。实际路径只放在 agent 私有配置文件：`<agentDir>/extension-data/pi-obsidian-wiki/personal-vault.json`，内容为 `{ "projectRoot": "/absolute/canonical/project/path", "root": "/absolute/canonical/personal/path" }`，其中 `projectRoot` 必须是规范化绝对路径，并与当前已信任项目 Vault 根目录精确匹配；该配对绑定不可省略或放宽。文件权限必须为 `0600`，父目录必须是普通私有目录。默认不创建该文件；操作员如需启用，应自行在当前 Pi agent 的数据目录手动创建。不同 agentDir 的 allowlist 完全独立。扩展不会替用户写真实 allowlist、不会猜测路径或检查其它 agentDir/HOME。

`personalVault` 默认为 `false`；扩展不会猜测 HOME、扫描其它 agentDir 或自动发现其它库。项目信任不等于个人库授权；只有当前 agentDir 下 operator-owned allowlist 明确指定的路径可被选择。allowlist/root/config 缺失、格式/权限不合规或路径边界不安全时，默认/all 检索仍只搜索 project；显式 personal 搜索/读取返回不可用错误，不会扩大范围。allowlist 必须是单链接普通文件且仅当前用户可读写（`0600`）；其目录不能经 symlink；personal root 必须是规范绝对目录，所有组件无 symlink，且有有效 `.pi-wiki/config.json`。目标不得等于/嵌套于项目 Vault，项目 Vault 也不得嵌套于目标。personal 按自己的 `index.excludePaths` 过滤；结果使用 `project`/`personal` 标签。`wiki_read` 在 personal 可用时必须显式传入 `vault: "project"` 或 `vault: "personal"`，不论页面在两个库、一个库还是都不存在。省略 `vault` 会直接返回「Wiki 来源必选」，不探查或读取任何库的目标页面。显式选择后只在所选库中读取，不回退其他库。未配置或没有授权且可用的 personal 来源时，可继续省略 `vault`，只读取项目库，返回格式不变。每库先独立计算 lexical/semantic score，再按分数全局降序、同分 project 优先、最后按路径稳定排序并应用总 limit；由于各 Vault 的 IDF 文档全集不同，跨 Vault raw lexical score 只是排序启发式而非严格可比较的统计量。每个 Vault 在本 agent 私有缓存下独立建立索引和向量快照。

个人库仅执行词法检索，不发送个人查询或页面到向量服务，也不复用项目 provider、token、向量回填。项目语义搜索继续严格匹配现有 `PI_WIKI_EMBEDDINGS_VAULT` 与项目 root。自动召回与显式检索使用相同授权解析；personal 加入时自动召回也标明来源。自动召回每库最多取该库 `recall.maxResults` 个候选，合并去重后按全局分数降序、同分 project 优先、路径升序排序；总返回上限是实际启用自动召回的 Vault 各自 `recall.maxResults` 之和，因此 project recall 禁用时，personal 的配额仍独立生效，高分 personal 候选不会因 project 配置而被挤出。只有启用自动召回的库计入候选与总上限。未配置 personal 时，搜索和读取沿用仅项目行为。`wiki_status`、`wiki_lint`、`wiki_reindex`、`wiki_reindex_embeddings` 当前仍严格只作用于项目 Vault；不会索引、检查或重建 personal 源。

项目配置的 `personalVault: true` 不是本机路径授权。配置无效、allowlist 缺失/无效、目标缺失或边界不安全时，默认 project/all 搜索仍只搜索项目；显式 personal 请求失败关闭。仅在合成临时 Vault/agentDir 中测试。不要把本文视为已配置或已读取任何真实 personal Vault。
