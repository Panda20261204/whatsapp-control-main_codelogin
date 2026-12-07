#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
COMPOSE=(docker compose -f docker-compose.protocol.yml)

# 加载本地部署配置；该文件已被 .gitignore 忽略，不会提交密钥和环境差异配置。
if [[ -f "$SCRIPT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$SCRIPT_DIR/.env"
  set +a
fi

info() { printf '\033[36m%s\033[0m\n' "$*"; }
ok() { printf '\033[32m%s\033[0m\n' "$*"; }
warn() { printf '\033[33m%s\033[0m\n' "$*" >&2; }
die() { printf '\033[31m错误：%s\033[0m\n' "$*" >&2; exit 1; }

check_requirements() {
  command -v git >/dev/null 2>&1 || die "未找到 Git，请先安装 Git。"
  command -v docker >/dev/null 2>&1 || die "未找到 Docker，请先安装并启动 Docker Desktop。"
  docker compose version >/dev/null 2>&1 || die "未找到 Docker Compose 插件。"
  [[ -f docker-compose.protocol.yml ]] || die "缺少 docker-compose.protocol.yml。"
}

ensure_protocol_network() {
  if ! docker network inspect whatsapp-protocol >/dev/null 2>&1; then
    warn "共享网络 whatsapp-protocol 不存在，正在创建（NATS 服务仍由后台项目负责）。"
    docker network create whatsapp-protocol >/dev/null
  fi
}

sync_code() {
  "$SCRIPT_DIR/.deploy.sh" sync
  ok "当前部署项目代码同步完成。后台和前端请分别执行各自项目目录下的 .deploy.sh sync。"
}

wait_for_services() {
  info "==> 等待服务启动"
  local attempt
  for attempt in {1..30}; do
    if curl -fsS http://127.0.0.1:8080/ >/dev/null 2>&1; then
      ok "部署完成："
      echo "  协议服务: http://localhost:${NODE_CONTROL_PORT:-8080}"
      "${COMPOSE[@]}" ps
      return 0
    fi
    sleep 2
  done
  warn "健康检查超时，请执行 '$0 logs' 查看日志。"
  "${COMPOSE[@]}" ps || true
  return 1
}

deploy() {
  info "==> 构建并启动协议服务（NATS 由后台项目统一提供）"
  ensure_protocol_network
  export VITE_BUILD_ID="$(date +%s)"
  "${COMPOSE[@]}" up -d --build
  wait_for_services
}

logs() {
  local service="${1:-all}"
  if [[ "$service" == "all" ]]; then
    "${COMPOSE[@]}" logs -f --tail=200
  else
    "${COMPOSE[@]}" logs -f --tail=200 "$service"
  fi
}

clean() {
  warn "将停止并删除容器、网络及孤儿资源，数据卷会保留。"
  read -r -p "确认继续？输入 yes：" answer
  [[ "$answer" == "yes" ]] || { echo "已取消。"; return 0; }
  "${COMPOSE[@]}" down --remove-orphans
  ok "容器和网络已清理，数据卷已保留。"
}

menu() {
  while true; do
    cat <<'EOF'

WhatsApp 协议服务 Docker 部署
  1) 部署/构建并启动
  2) 启动（不重新构建）
  3) 停止并删除容器
  4) 重启
  5) 重新构建并启动
  6) 查看状态
  7) 查看日志
  8) 清理容器和网络（保留数据卷）
  9) 拉取当前部署项目代码
  0) 退出
EOF
    read -r -p "请选择 [0-9]：" choice
    case "$choice" in
      1) deploy ;;
      2) ensure_protocol_network; "${COMPOSE[@]}" up -d; wait_for_services ;;
      3) "${COMPOSE[@]}" down ;;
      4) "${COMPOSE[@]}" restart; wait_for_services ;;
      5) export VITE_BUILD_ID="$(date +%s)"; "${COMPOSE[@]}" up -d --build --force-recreate; wait_for_services ;;
      6) "${COMPOSE[@]}" ps ;;
      7) logs ;;
      8) clean ;;
      9) sync_code ;;
      0) return 0 ;;
      *) warn "无效选项，请重新输入。" ;;
    esac
  done
}

check_requirements

case "${1:-menu}" in
  menu) menu ;;
  deploy|up) deploy ;;
  start) ensure_protocol_network; "${COMPOSE[@]}" up -d; wait_for_services ;;
  stop|down) "${COMPOSE[@]}" down ;;
  restart) "${COMPOSE[@]}" restart; wait_for_services ;;
  rebuild) export VITE_BUILD_ID="$(date +%s)"; "${COMPOSE[@]}" up -d --build --force-recreate; wait_for_services ;;
  sync|pull|update) sync_code ;;
  status|ps) "${COMPOSE[@]}" ps ;;
  logs) logs "${2:-all}" ;;
  clean) clean ;;
  help|-h|--help)
    cat <<'EOF'
用法：./deploy.sh [选项]

选项：
  deploy|up       构建并启动全部服务
  start           启动服务，不重新构建
  stop|down       停止并删除容器
  restart         重启服务
  rebuild         重新构建并强制重建容器
  sync|pull|update 拉取当前部署项目代码；不会自动重建容器
  status|ps       查看容器状态
  logs [服务名]   查看日志，可选 frontend/backend/node-control/mongodb/redis/nats
  clean           清理容器和网络，保留数据卷
  menu            进入交互式菜单（默认）
EOF
    ;;
  *) die "未知选项：$1。执行 ./deploy.sh --help 查看用法。" ;;
esac
