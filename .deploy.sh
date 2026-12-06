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
  git -C "$SCRIPT_DIR" pull --ff-only
  ok "部署项目代码同步完成。"
}

case "${1:-sync}" in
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
