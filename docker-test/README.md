# 隔离容器测试

在项目根目录执行：

```bash
docker build -f Dockerfile.test -t pi-obsidian-wiki-test:local .
docker run --rm --network none --memory 512m --cpus 2 --pids-limit 128 \
  --cap-drop ALL --security-opt no-new-privileges --read-only \
  --tmpfs /tmp:rw,nosuid,nodev,size=256m pi-obsidian-wiki-test:local
```

构建需要网络以拉取基础镜像和安装固定版本 Pi；运行阶段断网、非 root、容器根文件系统只读，不挂载宿主机 Wiki 或凭据。每次运行在容器临时目录建立合成 Wiki，运行节点测试并检查 Pi RPC 可以加载扩展启动。`--rm` 随进程结束删除容器及其临时数据；镜像保留，以便重复测试。

这些测试不调用真实模型：容器不含认证配置、运行时无网络。工具行为通过直接调用和 mock 注册测试；RPC 检查只确认加载扩展的 Pi 进程启动成功，不能证明模型端到端使用扩展。挂载真实 Wiki、凭据或启用网络前须单独评估和授权。
