#!/bin/sh
# Build a Linux x64 package of TOTN Desk (app + Node + llama-server + sd-cli).
# Run this on a Linux x64 machine. It creates TOTN-Desk-linux-x64.tar.gz.
set -u

DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$DIR" || exit 1

OUT_NAME="TOTN-Desk-linux-x64.tar.gz"
STAGE_NAME="TOTN-Desk-linux-x64"
STAGE_PARENT="$(mktemp -d)"
STAGE="$STAGE_PARENT/$STAGE_NAME"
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
NODE_VERSION=""
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  say_missing "Node.js 20+ binary. Install Node, or set TOTN_NODE_DIR to a folder with bin/node."
else
  NODE_VERSION=$($NODE_BIN --version 2>/dev/null | sed 's/^v//')
  NODE_MAJOR=${NODE_VERSION%%.*}
  case "$NODE_MAJOR" in ''|*[!0-9]*) NODE_MAJOR=0 ;; esac
  if [ "$NODE_MAJOR" -lt 20 ]; then
    say_missing "Node.js 20+ (found ${NODE_VERSION:-unknown}). Install Node 20 or newer, or set TOTN_NODE_DIR."
  else
    echo "  Node: $NODE_BIN (v$NODE_VERSION)"
  fi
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

rm -f "$OUT_NAME"
mkdir -p "$STAGE"

# Copy app source, excluding local state, profiles, and runtime folders that are replaced below.
# Use find with -prune so heavy folders are not traversed (tar --exclude is unreliable here).
find . -mindepth 1 \
  -path ./.git -prune -o \
  -path ./.chrome-app-profile -prune -o \
  -path ./.edge-app-profile -prune -o \
  -path ./.netlify -prune -o \
  -path ./.test-output -prune -o \
  -path ./.freebuff -prune -o \
  -path ./node -prune -o \
  -path ./llama.cpp -prune -o \
  -path ./llama.cpp-vulkan -prune -o \
  -path ./image-tool -prune -o \
  -path ./release -prune -o \
  -path ./release-apponly -prune -o \
  -path ./site-dist -prune -o \
  -path ./image-output -prune -o \
  -path './models/hub' -prune -o \
  -path './models/imported' -prune -o \
  -name '*.gguf' -prune -o \
  -name '*.log' -prune -o \
  -name 'TOTN-Desk-errors*.log' -prune -o \
  -name 'integration-verification.json' -prune -o \
  -name '*.tar.gz' -prune -o \
  -type f -print > "$STAGE_PARENT/filelist.txt"
# Strip leading ./ so tar stores clean relative paths.
sed -i 's|^\./||' "$STAGE_PARENT/filelist.txt"
grep -v '^$' "$STAGE_PARENT/filelist.txt" > "$STAGE_PARENT/filelist.clean.txt" && mv "$STAGE_PARENT/filelist.clean.txt" "$STAGE_PARENT/filelist.txt"
tar -czf "$STAGE_PARENT/base.tar.gz" -C "$DIR" -T "$STAGE_PARENT/filelist.txt"
tar -xzf "$STAGE_PARENT/base.tar.gz" -C "$STAGE"
rm -f "$STAGE_PARENT/filelist.txt" "$STAGE_PARENT/base.tar.gz"

# Ensure a clean node/ copy from the chosen Node dir, if one is bundled.
rm -rf "$STAGE/node"
if [ -d "$NODE_DIR" ]; then
  echo "  Copying Node from $NODE_DIR"
  ls -la "$NODE_DIR" >&2
  mkdir -p "$STAGE/node"
  cp -a "$NODE_DIR/." "$STAGE/node/"
  if [ ! -x "$STAGE/node/bin/node" ] && [ ! -x "$STAGE/node/node" ]; then
    echo "ERROR: node binary was not copied from $NODE_DIR" >&2
    find "$STAGE/node" -maxdepth 3 -type f -o -type l >&2 | head -20
    exit 1
  fi
fi

# Ensure llama.cpp/ copy from chosen dir.
rm -rf "$STAGE/llama.cpp"
mkdir -p "$STAGE/llama.cpp"
cp -a "$LLAMA_DIR/." "$STAGE/llama.cpp/"

# Ensure image-tool/ copy from chosen dir.
rm -rf "$STAGE/image-tool"
mkdir -p "$STAGE/image-tool"
cp -a "$SD_DIR/." "$STAGE/image-tool/"

# Make start script executable.
chmod +x "$STAGE/start-totn.sh"

# Create tar.gz.
rm -f "$OUT_NAME"
tar -czf "$OUT_NAME" -C "$STAGE_PARENT" "$STAGE_NAME"
rm -rf "$STAGE_PARENT"

echo "Created $OUT_NAME"
echo "To run on a Linux x64 machine: extract, then run ./start-totn.sh"