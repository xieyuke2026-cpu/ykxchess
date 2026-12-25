#!/bin/bash
# 停止 chess-marvis 静态站点服务与隧道
BASE="/Users/ryanxie/Desktop/agent work place"; RUN="$BASE/日志/runtime"
if pgrep -f "cloudflared tunnel --url http://127.0.0.1:8787" >/dev/null 2>&1; then
  pkill -f "cloudflared tunnel --url http://127.0.0.1:8787" && echo "tunnel stopped"
else echo "no tunnel running"; fi
if [ -f "$RUN/server.pid" ] && kill "$(cat "$RUN/server.pid")" 2>/dev/null; then
  echo "static server stopped"; rm -f "$RUN/server.pid"
else echo "static server not running"; fi
