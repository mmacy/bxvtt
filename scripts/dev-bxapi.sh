#!/usr/bin/env bash
# Start a bxapi server for bxvtt development, in anonymous local mode with its own database.
# The rate limit and the storage limit are off, because test runs create thousands of games.
# The database's name has bxapi's table layout, because a bxapi with another layout can't open the file.
# Usage: scripts/dev-bxapi.sh [port]   (default port: 8651)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BXAPI_DIR="${BXAPI_DIR:-$HOME/repos/bxapi}"
PORT="${1:-${BXAPI_PORT:-8651}}"
mkdir -p "$ROOT/.data"
cd "$BXAPI_DIR"
exec env BXAPI_PORT="$PORT" BXAPI_DATABASE="${BXAPI_DATABASE:-$ROOT/.data/bxapi-dev-$PORT-layout-5.db}" BXAPI_ALLOW_ANONYMOUS=true BXAPI_RATE_LIMIT_PER_MINUTE=0 BXAPI_MAX_CLIENT_BYTES="${BXAPI_MAX_CLIENT_BYTES:-0}" uv run bxapi
