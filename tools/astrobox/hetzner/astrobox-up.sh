#!/usr/bin/env bash
# Spin up an ephemeral Hetzner Cloud AstroBox worker (default EU cpx52 in fsn1 @ $0.162/hr),
# attach persistent volume `astrobox-data`, and optionally push & bootstrap local repo.
# Requires: HCLOUD_TOKEN in environment (never stored in files).
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AB="${ASTROBOX_BIN:-$REPO_DIR/.venv/bin/astrobox}"
NAME="${ASTROBOX_NAME:-astrobox-1}"
TYPE="${ASTROBOX_TYPE:-cpx42}"
LOC="${ASTROBOX_LOC:-hel1}"
VOL="${ASTROBOX_VOL:-}"
VOL_GB="${ASTROBOX_VOL_GB:-200}"
PUSH_LOCAL="${ASTROBOX_PUSH_LOCAL:-1}"

if [ -z "${HCLOUD_TOKEN:-}" ]; then
  echo "ERROR: Export HCLOUD_TOKEN first (never commit tokens)." >&2
  exit 1
fi

"$AB" cloud up --name "$NAME" --type "$TYPE" --location "$LOC" --volume "$VOL" --volume-gb "$VOL_GB"

if [ "$PUSH_LOCAL" = "1" ]; then
  echo "==> Waiting 20s for SSH/cloud-init before syncing local repo..." >&2
  sleep 20
  "$AB" cloud push --name "$NAME" --repo "$REPO_DIR"
fi
