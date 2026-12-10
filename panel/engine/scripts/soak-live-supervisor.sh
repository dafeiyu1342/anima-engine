#!/usr/bin/env bash
# scripts/soak-live-supervisor.sh
# 最简单的 supervisor：进程退出就等几秒再拉起。引擎自己不重启自己（这是设计），重启由这里或 systemd 做。
#
# 用法：
#   setsid nohup scripts/soak-live-supervisor.sh >/dev/null 2>&1 &     # 起
#   kill "$(cat ~/.lianxi-soak/supervisor.pid)"                          # 停 supervisor（它会先 TERM 子进程，让引擎存最后一份快照）
#
# 环境变量同 soak-live.mjs（SOAK_ROOT / SOAK_FEED_MIN / SOAK_FEED_MAX）。
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${SOAK_ROOT:-$HOME/.lianxi-soak}"
mkdir -p "$ROOT/logs"
echo $$ > "$ROOT/supervisor.pid"
CHILD=""
cleanup() {
  echo "$(date -Is) [supervisor] 收到停止信号，TERM 子进程 ${CHILD:-无}" >> "$ROOT/logs/supervisor.log"
  if [ -n "$CHILD" ] && kill -0 "$CHILD" 2>/dev/null; then kill -TERM "$CHILD"; wait "$CHILD" 2>/dev/null; fi
  rm -f "$ROOT/supervisor.pid" "$ROOT/engine.pid"
  exit 0
}
trap cleanup TERM INT
while true; do
  echo "$(date -Is) [supervisor] 启动引擎" >> "$ROOT/logs/supervisor.log"
  node "$HERE/soak-live.mjs" >> "$ROOT/logs/engine.out" 2>&1 &
  CHILD=$!
  echo "$CHILD" > "$ROOT/engine.pid"
  wait "$CHILD"
  CODE=$?
  echo "$(date -Is) [supervisor] 引擎退出，码 $CODE；5 秒后重启" >> "$ROOT/logs/supervisor.log"
  CHILD=""
  sleep 5 &
  wait $!
done
