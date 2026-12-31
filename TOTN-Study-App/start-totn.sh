#!/bin/sh
# Start TOTN Desk on Linux or macOS.
# Needs Node.js 20 or newer, and a llama-server binary for this OS in llama.cpp/
# (or set TOTN_LLAMA_DIR to the folder that holds it).
set -u
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

if [ -n "${TOTN_NODE:-}" ]; then
  NODE_BIN="$TOTN_NODE"
elif [ -x "$DIR/node/bin/node" ]; then
  NODE_BIN="$DIR/node/bin/node"
elif [ -x "$DIR/node/node" ]; then
  NODE_BIN="$DIR/node/node"
else
  NODE_BIN=$(command -v node 2>/dev/null || true)
fi

if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  echo "TOTN Desk needs Node.js 20 or newer. Install Node, or set TOTN_NODE to the node program." >&2
  exit 1
fi

LLAMA_DIR="${TOTN_LLAMA_DIR:-$DIR/llama.cpp}"
case "$LLAMA_DIR" in
  /*) ;;
  *) LLAMA_DIR="$DIR/$LLAMA_DIR" ;;
esac
if [ ! -x "$LLAMA_DIR/llama-server" ]; then
  echo "TOTN Desk could not find $LLAMA_DIR/llama-server." >&2
  echo "Put the Linux or macOS llama.cpp server there, or set TOTN_LLAMA_DIR to its folder." >&2
  exit 1
fi

exec "$NODE_BIN" "$DIR/server.mjs" --open "$@"
