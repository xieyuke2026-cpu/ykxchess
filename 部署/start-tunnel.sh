#!/bin/bash
# chess-marvis 静态站点：启动本地服务 + cloudflared 快速隧道
set -e
BASE="/Users/ryanxie/Desktop/agent work place"
PUB="$BASE/发布"; RUN="$BASE/日志/runtime"; PORT=8787
mkdir -p "$RUN" "$PUB"
[ -f "$PUB/index.html" ] || cp "$BASE/chess-marvis.html" "$PUB/index.html"
[ -f "$PUB/chess-marvis.html" ] || cp "$BASE/chess-marvis.html" "$PUB/chess-marvis.html"
if ! lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  nohup /usr/bin/python3 -m http.server $PORT --bind 127.0.0.1 --directory "$PUB" > "$RUN/server.log" 2>&1 &
  echo $! > "$RUN/server.pid"; echo "static server started (pid $!)"
else echo "static server already running"; fi
if ! pgrep -f "cloudflared tunnel --url http://127.0.0.1:$PORT" >/dev/null 2>&1; then
  nohup /Users/ryanxie/.local/bin/cloudflared tunnel --url http://127.0.0.1:$PORT --no-autoupdate > "$RUN/tunnel.log" 2>&1 &
  echo $! > "$RUN/tunnel.pid"; echo "tunnel started (pid $!)"
else echo "tunnel already running"; fi
sleep 8
echo "PUBLIC URL: $(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$RUN/tunnel.log" | head -1)"
