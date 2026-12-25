#!/usr/bin/env bash
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1
cd "$(dirname "$0")/.."
node --check main.js
node tests/run-tests.js
python3 tests/audit.py --notes-dir tests/fixtures/vault
if [ -n "${AUDIT_NOTES_DIR:-}" ]; then
  python3 tests/audit.py --notes-dir "$AUDIT_NOTES_DIR"
fi
