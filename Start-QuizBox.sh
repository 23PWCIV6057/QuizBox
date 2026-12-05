#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "[QuizBox] Node.js is not installed on this computer."
  echo "Please install Node.js LTS (https://nodejs.org) once, then double-click Start-QuizBox.sh again."
  read -r -p "Press Enter to close..."
  exit 1
fi

echo "Starting QuizBox Offline Classroom Server..."
echo "Opening Teacher Portal at http://localhost:8080/admin ..."

(sleep 1 && command -v xdg-open >/dev/null 2>&1 && xdg-open "http://localhost:8080/admin" >/dev/null 2>&1) &
node server.js
