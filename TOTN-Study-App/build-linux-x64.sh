#!/bin/sh
# Build a Linux x64 package of TOTN Desk (app + Node + llama-server + sd-cli).
# Run this on a Linux x64 machine. It creates TOTN-Desk-linux-x64.tar.gz.
set -u

DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$DIR" || exit 1

OUT_NAME="TOTN-Desk-linux-x64.tar.gz"
STAGE="TOTN-Desk-linux-x64"
NODE_DIR="${TOTN_NODE_DIR:-$DIR/node}"
LLAMA_DIR="${TOTN_LLAMA_DIR:-$DIR/llama.cpp}"
SD_DIR="${TOTN_SD_DIR:-$DIR/image-tool}"

missing=0
say_missing() { echo "  - $1" >&2; missing=1; }

echo "Checking required runtime files..."

# Node
NODE_BIN=""
if [ -x "$NODE_DIR/bin/node" ]; then NODE_BIN="$NODE_DIR/bin/node";
elif [ -x "$NODE_DIR/node" ]; then NODE_BIN="$NODE_DIR/node";
else NODE_BIN=$(command -v node 2>/dev/null || true); fi
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  say_missing "Node.js 20+ binary. Install Node, or set TOTN_NODE_DIR to a folder with bin/node."
else
  echo "  Node: $NODE_BIN"
fi

# llama-server
LLAMA_SERVER="$LLAMA_DIR/llama-server"
if [ ! -x "$LLAMA_SERVER" ]; then
  say_missing "llama-server for Linux x64 in $LLAMA_DIR. Download a Linux build of llama.cpp (b13728 or newer) and put llama-server (plus its .so files) there, or set TOTN_LLAMA_DIR."
else
  echo "  llama-server: $LLAMA_SERVER"
fi

# sd-cli
SD_CLI="$SD_DIR/sd-cli"
if [ ! -x "$SD_CLI" ]; then
  say_missing "sd-cli for Linux x64 in $SD_DIR. Download stable-diffusion.cpp for Linux and put sd-cli (plus its .so files) there, or set TOTN_SD_DIR."
else
  echo "  sd-cli: $SD_CLI"
fi

if [ "$missing" -ne 0 ]; then
  echo ""
  echo "Missing runtime files. Supply or download these, then rerun:"
  echo "  - Node.js 20+ (https://nodejs.org) -> $NODE_DIR or set TOTN_NODE_DIR"
  echo "  - llama.cpp Linux build with llama-server (https://github.com/ggml-org/llama.cpp/releases) -> $LLAMA_DIR or set TOTN_LLAMA_DIR"
  echo "  - stable-diffusion.cpp Linux build with sd-cli (https://github.com/leejet/stable-diffusion.cpp) -> $SD_DIR or set TOTN_SD_DIR"
  exit 1
fi

echo "All runtime files found. Packaging..."

rm -rf "$STAGE"
mkdir -p "$STAGE"

# Copy app source (exclude dev/test artifacts and large folders handled below).
# We copy the whole folder then remove what should not ship.
cp -a "$DIR/." "$STAGE/"
# Remove VCS, test output, logs, and any nested node/llama/image folders we will replace.
rm -rf "$STAGE/.git" "$STAGE/.test-output" "$STAGE/.freebuff" "$STAGE/.netlify"
rm -f "$STAGE"/*.log "$STAGE"/TOTN-Desk-errors*.log

# Ensure a clean node/ copy from the chosen Node dir.
rm -rf "$STAGE/node"
if [ "$NODE_DIR" != "$DIR/node" ]; then
  mkdir -p "$STAGE/node"
  cp -a "$NODE_DIR/." "$STAGE/node/"
fi

# Ensure llama.cpp/ copy from chosen dir.
rm -rf "$STAGE/llama.cpp"
if [ "$LLAMA_DIR" != "$DIR/llama.cpp" ]; then
  mkdir -p "$STAGE/llama.cpp"
  cp -a "$LLAMA_DIR/." "$STAGE/llama.cpp/"
fi

# Ensure image-tool/ copy from chosen dir.
rm -rf "$STAGE/image-tool"
if [ "$SD_DIR" != "$DIR/image-tool" ]; then
  mkdir -p "$STAGE/image-tool"
  cp -a "$SD_DIR/." "$STAGE/image-tool/"
fi

# Make start script executable.
chmod +x "$STAGE/start-totn.sh"

# Create tar.gz.
rm -f "$OUT_NAME"
tar -czf "$OUT_NAME" "$STAGE"
rm -rf "$STAGE"

echo "Created $OUT_NAME"
echo "To run on a Linux x64 machine: extract, then run ./start-totn.sh"