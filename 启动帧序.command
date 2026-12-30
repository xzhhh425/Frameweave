#!/bin/bash
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export PYTHONNOUSERSITE=1
url="http://127.0.0.1:8736"

running() {
  curl --noproxy '*' -fs --max-time 2 "$url/api/status" | grep -q '"app":"frameweave"'
}
open_editor() {
  if [[ "${1:-}" != "--no-open" ]]; then
    if [[ "$(uname -s)" == "Darwin" ]]; then open "$url/"
    elif command -v xdg-open >/dev/null; then xdg-open "$url/"
    fi
  fi
}

if running; then
  echo "帧序已启动，访问 $url/"
  open_editor "${1:-}"
  exit 0
fi

if ! command -v ffprobe >/dev/null || ! ffmpeg -hide_banner -h filter=scale 2>&1 | grep -q reset_sar || ! ffmpeg -hide_banner -encoders 2>/dev/null | grep -q ' libx264 '; then
  echo "需要包含 libx264 和 reset_sar 的新版 FFmpeg 及 ffprobe。可用 Homebrew 安装 ffmpeg。"
  exit 1
fi

echo "正在准备帧序…"
director=""
if [[ "$(uname -s)-$(uname -m)" == "Darwin-arm64" && -z "${FRAMEWEAVE_NO_DIRECTOR:-}" ]]; then
  director="--director"
fi
if [[ ! -x .venv/bin/python || uv.lock -nt .venv/.frameweave-ready ]]; then
  if ! command -v uv >/dev/null; then
    echo "首次安装需要 uv，请参阅 README.md。"
    exit 1
  fi
  if [[ -n "$director" ]] && ! uv sync --frozen --extra director; then
    echo "编导环境未安装完整，将继续安装逐行脚本和视频剪辑功能。"
    director=""
  fi
  if [[ -z "$director" ]]; then uv sync --frozen --inexact; fi
  touch .venv/.frameweave-ready
fi

.venv/bin/python scripts/prepare_model.py
if [[ -n "$director" ]] && .venv/bin/python -c 'import importlib.util as i, sys; sys.exit(i.find_spec("mlx_vlm") is None)'; then
  if ! .venv/bin/python scripts/prepare_model.py --director; then
    echo "编导模型暂不可用，可以先用逐行脚本剪辑。"
    export FRAMEWEAVE_NO_DIRECTOR=1
  fi
fi

if [[ ! -f ui/dist/index.html ]] || [[ -n "$(find ui/src ui/public ui/index.html ui/package-lock.json ui/vite.config.ts -type f -newer ui/dist/index.html -print -quit)" ]]; then
  if ! command -v npm >/dev/null; then
    echo "构建界面需要 Node.js 和 npm，请参阅 README.md。"
    exit 1
  fi
  (
    cd ui
    if [[ ! -x node_modules/.bin/vite || package-lock.json -nt node_modules/.package-lock.json ]]; then
      npm ci --no-audit --no-fund
    fi
    npm run build
  )
fi

echo "正在载入本地模型，首次启动需要一些时间。就绪后访问 $url/ ，关闭服务请按 Ctrl+C。"
if [[ "${1:-}" != "--no-open" ]]; then
  server_pid=$$
  (
    while kill -0 "$server_pid" 2>/dev/null; do
      if running; then
        echo "帧序已就绪，正在打开编辑器。"
        open_editor
        exit 0
      fi
      sleep 0.5
    done
  ) &
fi
exec .venv/bin/python -m uvicorn app.server:create_app --factory --host 127.0.0.1 --port 8736 --no-access-log
