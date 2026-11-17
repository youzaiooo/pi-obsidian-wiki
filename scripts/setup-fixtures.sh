#!/bin/bash
# 阶段0：生成只读副本（fixtures）
# 用于基线测试，验证副本与源库哈希一致

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEST_DIR="$SCRIPT_DIR/../test"
FIXTURES_DIR="$TEST_DIR/fixtures"
WIKI_DIR="$HOME/wiki"

echo "====================================================================="
echo "阶段0：生成只读副本"
echo "====================================================================="
echo

# 1. 清理旧副本
if [ -d "$FIXTURES_DIR" ]; then
  echo "清理旧副本..."
  rm -rf "$FIXTURES_DIR"
fi

mkdir -p "$FIXTURES_DIR"

# 2. 复制ops-wiki
echo "复制 ops-wiki..."
cp -r "$WIKI_DIR/ops-wiki" "$FIXTURES_DIR/ops-wiki-readonly"

# 3. 复制sekhmet-wiki
echo "复制 sekhmet-wiki..."
cp -r "$WIKI_DIR/sekhmet-wiki" "$FIXTURES_DIR/sekhmet-wiki-readonly"

# 4. 验证哈希
echo
echo "验证哈希一致性..."
echo

echo "源库 ops-wiki:"
OPS_SRC_HASH=$(cd "$WIKI_DIR/ops-wiki" && find . -type f -name "*.md" | sort | xargs sha256sum | sha256sum | cut -d' ' -f1)
echo "  $OPS_SRC_HASH"

echo "副本 ops-wiki-readonly:"
OPS_DST_HASH=$(cd "$FIXTURES_DIR/ops-wiki-readonly" && find . -type f -name "*.md" | sort | xargs sha256sum | sha256sum | cut -d' ' -f1)
echo "  $OPS_DST_HASH"

echo
echo "源库 sekhmet-wiki:"
SEKHMET_SRC_HASH=$(cd "$WIKI_DIR/sekhmet-wiki" && find . -type f -name "*.md" | sort | xargs sha256sum | sha256sum | cut -d' ' -f1)
echo "  $SEKHMET_SRC_HASH"

echo "副本 sekhmet-wiki-readonly:"
SEKHMET_DST_HASH=$(cd "$FIXTURES_DIR/sekhmet-wiki-readonly" && find . -type f -name "*.md" | sort | xargs sha256sum | sha256sum | cut -d' ' -f1)
echo "  $SEKHMET_DST_HASH"

echo
if [ "$OPS_SRC_HASH" = "$OPS_DST_HASH" ] && [ "$SEKHMET_SRC_HASH" = "$SEKHMET_DST_HASH" ]; then
  echo "✓ 哈希验证通过，副本与源库完全一致"
  echo
  echo "====================================================================="
  echo "只读副本已生成: $FIXTURES_DIR"
  echo "====================================================================="
  exit 0
else
  echo "✗ 哈希验证失败，副本与源库不一致"
  exit 1
fi
