#!/bin/bash
# 设置WIKI_HOME环境变量（通过systemd drop-in）
# 用法: ./setup-wiki-env.sh "/path/to/vault"

set -e

if [ $# -eq 0 ]; then
  echo "用法: $0 <vault-path>"
  echo ""
  echo "示例:"
  echo "  $0 /home/hermes/wiki/ops-wiki"
  echo "  $0 \"/home/hermes/wiki/ops-wiki,/home/hermes/wiki/sekhmet-wiki\""
  echo ""
  echo "说明:"
  echo "  - 单个vault: 传入一个路径"
  echo "  - 多个vault: 用逗号分隔（靠前的优先搜索）"
  exit 1
fi

VAULT_PATH="$1"
DROP_IN_DIR="/etc/systemd/system/pi-web.service.d"
DROP_IN_FILE="$DROP_IN_DIR/wiki.conf"

echo "====================================================================="
echo "设置 pi-obsidian-wiki 环境变量"
echo "====================================================================="
echo

# 验证路径（对于多vault情况，只验证第一个）
FIRST_VAULT=$(echo "$VAULT_PATH" | cut -d',' -f1)
if [ ! -d "$FIRST_VAULT" ]; then
  echo "错误: vault路径不存在: $FIRST_VAULT"
  exit 1
fi

echo "Vault路径: $VAULT_PATH"
echo

# 创建drop-in目录
echo "创建systemd drop-in目录..."
sudo mkdir -p "$DROP_IN_DIR"

# 写入配置
echo "写入配置到 $DROP_IN_FILE ..."
cat <<EOF | sudo tee "$DROP_IN_FILE" > /dev/null
[Service]
Environment="WIKI_HOME=$VAULT_PATH"
EOF

echo "✓ 配置已写入"
echo

# 重载systemd
echo "重载systemd配置..."
sudo systemctl daemon-reload
echo "✓ systemd已重载"
echo

# 重启Pi Web
echo "重启Pi Web服务..."
sudo systemctl restart pi-web
echo "✓ Pi Web已重启"
echo

# 验证
echo "====================================================================="
echo "配置完成"
echo "====================================================================="
echo
echo "验证:"
echo "  查看配置: cat $DROP_IN_FILE"
echo "  查看状态: sudo systemctl status pi-web"
echo
echo "使用:"
echo "  在Pi会话中运行: wiki_search({query: \"test\"})"
echo
echo "变更vault路径:"
echo "  1. 重新运行此脚本"
echo "  2. 或手动编辑 $DROP_IN_FILE"
echo "  3. 然后运行: sudo systemctl daemon-reload && sudo systemctl restart pi-web"
echo
