#!/usr/bin/env bash
# Quote fees, deploy contracts/ascribe.py, and record the address for the frontend.
# Usage: ./scripts/deploy.sh [network]   (default: studionet)
set -euo pipefail

NETWORK="${1:-studionet}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if ! command -v genlayer >/dev/null 2>&1; then
  echo "GenLayer CLI not found. Install it and make sure 'genlayer' is on PATH (0.40.0+)." >&2
  exit 1
fi

if genlayer account list 2>&1 | grep -q "No accounts found"; then
  echo "No GenLayer account found. Create one with: genlayer account create --name ascribe" >&2
  exit 1
fi

echo "Setting network to $NETWORK"
genlayer network set "$NETWORK"

echo "Quoting deploy fees..."
if FEES="$(genlayer estimate-fees --json 2>/dev/null)" && [ -n "$FEES" ]; then
  FEE_ARGS=(--fees "$FEES")
else
  echo "Could not quote fees; letting the CLI estimate at deploy time."
  FEE_ARGS=()
fi

echo "Deploying contracts/ascribe.py..."
OUTPUT="$(genlayer deploy --contract contracts/ascribe.py "${FEE_ARGS[@]}" 2>&1)"
echo "$OUTPUT"

ADDRESS="$(printf '%s' "$OUTPUT" | grep -oE '0x[a-fA-F0-9]{40}\b' | head -n1 || true)"
if [ -z "$ADDRESS" ]; then
  echo "Deploy finished but no contract address was found. Copy it manually." >&2
  exit 1
fi
echo "Contract address: $ADDRESS"

case "$NETWORK" in
  studionet) FRONTEND_CHAIN="studionet" ;;
  testnet-bradbury|testnetBradbury) FRONTEND_CHAIN="testnetBradbury" ;;
  localnet) FRONTEND_CHAIN="localnet" ;;
  *) FRONTEND_CHAIN="studionet" ;;
esac

ENV_PATH="$ROOT/frontend/.env.local"
if [ -f "$ENV_PATH" ]; then
  cp "$ENV_PATH" "$ENV_PATH.bak"
  echo "Existing frontend/.env.local backed up to .env.local.bak"
fi
{
  echo "VITE_ASCRIBE_ADDRESS=$ADDRESS"
  echo "VITE_CHAIN=$FRONTEND_CHAIN"
} > "$ENV_PATH"
echo "Wrote frontend/.env.local"

echo
echo "Next: cd frontend && npm install && npm run dev"
