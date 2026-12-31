#!/bin/sh
# Double-click launcher for TOTN Desk on macOS.
# Runs the same start-totn.sh used on Linux.
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec "$DIR/start-totn.sh" "$@"
