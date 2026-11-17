#!/bin/bash
# 设置WIKI_HOME环境变量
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
BASHRC="$HOME/.bashrc"
PROFILE="$HOME/.profile"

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

# 方法1: systemd drop-in（如果Pi作为systemd服务运行）
echo "[1/3] 配置systemd drop-in（为systemd服务准备）..."

if sudo mkdir -p "$DROP_IN_DIR" 2>/dev/null; then
  cat <<EOF | sudo tee "$DROP_IN_FILE" > /dev/null
[Service]
Environment="WIKI_HOME=$VAULT_PATH"
EOF
  echo "  ✓ systemd配置已写入: $DROP_IN_FILE"
  
  # 尝试重载systemd
  if sudo systemctl daemon-reload 2>/dev/null; then
    echo "  ✓ systemd已重载"
    
    # 尝试重启服务（如果存在）
    if systemctl is-active --quiet pi-web 2>/dev/null; then
      sudo systemctl restart pi-web
      echo "  ✓ pi-web服务已重启"
    elif systemctl list-units --type=service --all | grep -q pi 2>/dev/null; then
      echo "  ⚠ 检测到Pi相关服务，但不是pi-web.service"
      echo "    请手动重启Pi服务以应用环境变量"
    else
      echo "  ℹ Pi不作为systemd服务运行（配置已保留，将来可用）"
    fi
  fi
else
  echo "  ⚠ 无sudo权限，跳过systemd配置"
fi

echo

# 方法2: ~/.bashrc（用户shell环境）
echo "[2/3] 配置用户shell环境..."

if grep -q "WIKI_HOME" "$BASHRC" 2>/dev/null; then
  echo "  ℹ ~/.bashrc中已存在WIKI_HOME配置"
  echo "    当前值: $(grep WIKI_HOME "$BASHRC" | head -1)"
  read -p "    是否更新? (y/N): " -n 1 -r
  echo
  if [[ $REPLY =~ ^[Yy]$ ]]; then
    # 删除旧的WIKI_HOME行
    sed -i '/export WIKI_HOME=/d' "$BASHRC"
    echo "export WIKI_HOME=\"$VAULT_PATH\"" >> "$BASHRC"
    echo "  ✓ ~/.bashrc已更新"
  else
    echo "  - 保持现有配置"
  fi
else
  echo "export WIKI_HOME=\"$VAULT_PATH\"" >> "$BASHRC"
  echo "  ✓ 已添加到~/.bashrc"
fi

echo

# 方法3: 当前shell
echo "[3/3] 设置当前shell环境..."
export WIKI_HOME="$VAULT_PATH"
echo "  ✓ 当前shell的WIKI_HOME已设置"

echo
echo "====================================================================="
echo "配置完成"
echo "====================================================================="
echo
echo "环境变量已设置为: $WIKI_HOME"
echo
echo "验证方法:"
echo "  1. 新终端中: echo \$WIKI_HOME"
echo "  2. Pi中测试: wiki_search({query: \"test\"})"
echo
echo "如果wiki_search提示'WIKI_HOME未设置':"
echo "  - 重新打开终端（使.bashrc生效）"
echo "  - 或运行: source ~/.bashrc"
echo "  - 或手动: export WIKI_HOME=\"$VAULT_PATH\""
echo
