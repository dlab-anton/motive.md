#!/usr/bin/env bash
# Immediately DELETE an AstroBox Hetzner Cloud server to stop hourly compute billing.
# Preserves the persistent `astrobox-data` NVMe volume unless DELETE_VOLUME=<name> is set.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AB="${ASTROBOX_BIN:-$REPO_DIR/.venv/bin/astrobox}"
NAME="${ASTROBOX_NAME:-astrobox-1}"

if [ -z "${HCLOUD_TOKEN:-}" ]; then
  echo "ERROR: Export HCLOUD_TOKEN first." >&2
  exit 1
fi

if [ -n "${DELETE_VOLUME:-}" ]; then
  "$AB" cloud down --name "$NAME" --delete-volume "$DELETE_VOLUME"
else
  "$AB" cloud down --name "$NAME"
fi
"$AB" cloud status
