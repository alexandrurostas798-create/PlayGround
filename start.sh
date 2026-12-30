#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-$(cd "$(dirname "$0")" && pwd)}"
cd "$PROJECT_DIR"
PORT="${PORT:-3000}"
BUILD_DIR="$PROJECT_DIR/dist"
DEPLOYMENT_FILE="/home/runner/work/_temp/omgithub-web/deployment-output.json"

timed() {
  /usr/bin/time -p "$@"
}

timed test -f "$PROJECT_DIR/public/index.html"
timed test -f "$PROJECT_DIR/public/game.js"

# Install only if this project defines package-managed dependencies.
if [[ -f "$PROJECT_DIR/package.json" ]]; then
  if [[ -f "$PROJECT_DIR/package-lock.json" ]]; then
    timed npm ci --no-audit --no-fund
  else
    timed npm install --no-audit --no-fund
  fi
else
  echo 'Static project has no package-managed dependencies to install.'
fi

# Build the static deployment directory from the checked-in browser source.
timed mkdir -p "$BUILD_DIR"
timed cp "$PROJECT_DIR/public/index.html" "$BUILD_DIR/index.html"
timed cp "$PROJECT_DIR/public/game.js" "$BUILD_DIR/game.js"
timed mkdir -p "$(dirname "$DEPLOYMENT_FILE")"
timed node - "$PROJECT_DIR" "$BUILD_DIR" "$DEPLOYMENT_FILE" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const [project, directory, output] = process.argv.slice(2);
fs.writeFileSync(output, JSON.stringify({
  project: path.resolve(project),
  directory: path.resolve(directory),
}) + '\n');
NODE

echo "Serving $BUILD_DIR on 0.0.0.0:$PORT"
timed python3 -m http.server "$PORT" --bind 0.0.0.0 --directory "$BUILD_DIR"
