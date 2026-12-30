#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-$(cd "$(dirname "$0")" && pwd)}"
cd "$PROJECT_DIR"
: "${CAPTURE_URL:?Set CAPTURE_URL to the exact preview URL}"
: "${CAPTURE_DIR:?Set CAPTURE_DIR to the evidence output directory}"
: "${RUNTIME_DIR:?RUNTIME_DIR must point to the preview runtime}"

CAPTURE_RUNNER="$RUNTIME_DIR/scripts/default-capture.mjs"
if [[ ! -f "$CAPTURE_RUNNER" ]]; then
  echo "Capture runtime not found: $CAPTURE_RUNNER" >&2
  exit 1
fi

/usr/bin/time -p mkdir -p "$CAPTURE_DIR"

# The runtime capture runner opens the supplied URL in its managed browser,
# waits for visible content and loaded fonts, captures both viewports, then
# closes the browser in its own finally block. Strict mode turns page errors
# and same-origin failed requests into rendering failures.
set +e
/usr/bin/time -p env \
  CAPTURE_URL="$CAPTURE_URL" \
  CAPTURE_DIR="$CAPTURE_DIR" \
  CAPTURE_START_SELECTOR="#play" \
  CAPTURE_STRICT=1 \
  node "$CAPTURE_RUNNER"
status=$?
set -e
if [[ "$status" -ne 0 ]]; then
  exit "$status"
fi

/usr/bin/time -p test -s "$CAPTURE_DIR/final-desktop.png"
/usr/bin/time -p test -s "$CAPTURE_DIR/final-mobile.png"
/usr/bin/time -p file "$CAPTURE_DIR/final-desktop.png" "$CAPTURE_DIR/final-mobile.png"
