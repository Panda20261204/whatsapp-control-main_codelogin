#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

info() { printf '\033[36m%s\033[0m\n' "$*"; }
ok() { printf '\033[32m%s\033[0m\n' "$*"; }
die() { printf '\033[31m错误：%s\033[0m\n' "$*" >&2; exit 1; }

sync_code() {
  command -v git >/dev/null 2>&1 || die "未找到 Git。"
  [[ -d "$SCRIPT_DIR/.git" ]] || die "当前目录不是 Git 仓库：$SCRIPT_DIR"
  info "==> 同步部署项目代码"
  local backup_dir pull_status
  backup_dir="$(mktemp -d)"
  if [[ -f "$SCRIPT_DIR/.env" ]]; then cp "$SCRIPT_DIR/.env" "$backup_dir/.env"; fi
  git -C "$SCRIPT_DIR" checkout -- .env 2>/dev/null || true
  if git -C "$SCRIPT_DIR" pull --ff-only; then pull_status=0; else pull_status=$?; fi
  if [[ -f "$backup_dir/.env" ]]; then cp "$backup_dir/.env" "$SCRIPT_DIR/.env"; fi
  rm -rf "$backup_dir"
  [[ "$pull_status" -eq 0 ]] || return "$pull_status"
  ok "部署项目代码同步完成。"
}

menu() {
  while true; do
    cat <<'EOF'

协议服项目代码管理
  1) 拉取最新代码
  2) 查看 Git 状态
  0) 退出
EOF
    read -r -p "请选择 [0-2]：" choice
    case "$choice" in
      1) sync_code ;;
      2) git -C "$SCRIPT_DIR" status --short ;;
      0) return 0 ;;
      *) die "无效选项，请重新输入。" ;;
    esac
  done
}

case "${1:-menu}" in
  menu) menu ;;
  sync|pull|update) sync_code ;;
  status|ps) git -C "$SCRIPT_DIR" status --short ;;
  help|-h|--help)
    printf '%s\n' \
      "用法：./.deploy.sh [sync|status]" \
      "  sync            拉取当前部署项目代码（默认）" \
      "  status          查看当前项目 Git 状态"
    ;;
  *) die "未知选项：$1。执行 ./.deploy.sh --help 查看用法。" ;;
esac
