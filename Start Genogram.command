#!/bin/bash
# Double-click to start the app and open the Genogram in your browser.
# Keep the window that opens — closing it stops the app.

export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
cd "$(dirname "$0")" || exit 1
URL="http://localhost:4321/genogram"

if curl -s -o /dev/null "http://localhost:4321/api/genogram"; then
  echo "Already running — opening the Genogram."
  open "$URL"; exit 0
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found. Install it from https://nodejs.org and try again."
  read -r -p "Press return to close."; exit 1
fi

( sleep 1.5; open "$URL" ) &
echo "──────────────────────────────────────────────"
echo "  Genogram running at $URL"
echo "  Keep THIS window open while you use it."
echo "  To stop: close this window (or press Ctrl-C)."
echo "──────────────────────────────────────────────"
exec node server.mjs
