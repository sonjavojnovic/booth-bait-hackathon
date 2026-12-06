#!/usr/bin/env bash
# ALL-NIGHTER booth launcher for macOS / Linux: ./start.sh  (options are passed on: ./start.sh --lan)
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed: https://nodejs.org"
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "Installing packages..."
  npm install
fi
npm run booth -- "$@"
