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
BASHRC="$HOME/.bashrc"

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

# 方法1: systemd服务配置
echo "[1/3] 配置systemd服务..."

# 检查用户级服务
if systemctl --user list-units --type=service --all 2>/dev/null | grep -q pi-web; then
  echo "  ✓ 检测到用户级Pi服务 (systemctl --user pi-web.service)"
  
  USER_DROP_IN_DIR="$HOME/.config/systemd/user/pi-web.service.d"
  USER_DROP_IN_FILE="$USER_DROP_IN_DIR/wiki.conf"
  
  mkdir -p "$USER_DROP_IN_DIR"
  
  cat > "$USER_DROP_IN_FILE" <<EOF
[Service]
Environment="WIKI_HOME=$VAULT_PATH"
EOF
  
  echo "  ✓ 用户服务配置已写入: $USER_DROP_IN_FILE"
  
  systemctl --user daemon-reload
  echo "  ✓ 用户服务已重载"
  
  if systemctl --user restart pi-web 2>/dev/null; then
    echo "  ✓ pi-web用户服务已重启"
  else
    echo "  ⚠ 无法重启pi-web服务，请手动运行:"
    echo "    systemctl --user restart pi-web"
  fi
  
# 检查系统级服务
elif systemctl list-units --type=service --all 2>/dev/null | grep -q pi-web; then
  echo "  ✓ 检测到系统级Pi服务 (sudo systemctl pi-web.service)"
  
  SYSTEM_DROP_IN_DIR="/etc/systemd/system/pi-web.service.d"
  SYSTEM_DROP_IN_FILE="$SYSTEM_DROP_IN_DIR/wiki.conf"
  
  if sudo mkdir -p "$SYSTEM_DROP_IN_DIR" 2>/dev/null; then
    cat <<EOF | sudo tee "$SYSTEM_DROP_IN_FILE" > /dev/null
[Service]
Environment="WIKI_HOME=$VAULT_PATH"
EOF
    echo "  ✓ 系统服务配置已写入: $SYSTEM_DROP_IN_FILE"
    
    sudo systemctl daemon-reload
    echo "  ✓ 系统服务已重载"
    
    if sudo systemctl restart pi-web 2>/dev/null; then
      echo "  ✓ pi-web系统服务已重启"
    else
      echo "  ⚠ 无法重启pi-web服务，请手动运行:"
      echo "    sudo systemctl restart pi-web"
    fi
  else
    echo "  ⚠ 无sudo权限，跳过系统服务配置"
  fi
  
else
  echo "  ℹ 未检测到Pi systemd服务"
  echo "    如果Pi将来作为服务运行，可重新运行此脚本"
fi

echo

# 方法2: ~/.bashrc（用户shell环境）
echo "[2/3] 配置用户shell环境..."

if grep -q "export WIKI_HOME=" "$BASHRC" 2>/dev/null; then
  echo "  ℹ ~/.bashrc中已存在WIKI_HOME配置"
  CURRENT_VALUE=$(grep "export WIKI_HOME=" "$BASHRC" | head -1)
  echo "    当前值: $CURRENT_VALUE"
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
echo "  1. 当前shell中: echo \$WIKI_HOME"
echo "  2. 新终端中: echo \$WIKI_HOME"
echo "  3. Pi中测试: wiki_search({query: \"test\"})"
echo
echo "如果wiki_search提示'WIKI_HOME未设置':"
echo "  - 重新打开终端（使.bashrc生效）"
echo "  - 或运行: source ~/.bashrc"
echo "  - 如果Pi是systemd服务，确认已重启服务"
echo
