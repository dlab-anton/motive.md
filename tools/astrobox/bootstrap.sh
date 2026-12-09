#!/usr/bin/env bash
# One-command bootstrap for AstroBox on Ubuntu 24.04 (Hetzner Server Auction or local Linux).
# Installs: Python venv + astrobox editable package, s5cmd (AWS Open Data TESS fast sync),
# initializes /data/astrobox (or $ASTROBOX_DATA), and optionally installs Tailscale.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_DIR="${ASTROBOX_DATA:-$HOME/astrobox-data}"
S5CMD_VER="${S5CMD_VER:-2.3.0}"
INSTALL_TAILSCALE="${INSTALL_TAILSCALE:-0}"

echo "==> [1/5] Checking Python 3..."
PY_BIN="${PYTHON_BIN:-$(command -v python3.12 || command -v python3.13 || command -v python3 || true)}"
if [ -z "$PY_BIN" ]; then
  echo "ERROR: python3 is required. On Ubuntu: sudo apt-get update && sudo apt-get install -y python3 curl" >&2
  exit 1
fi

echo "==> [2/5] Creating virtualenv with ${PY_BIN} and installing astrobox..."
rm -rf "$REPO_DIR/.venv"
if ! "$PY_BIN" -m venv "$REPO_DIR/.venv" 2>/dev/null; then
  echo "    (ensurepip unavailable; bootstrapping pip via get-pip.py)"
  rm -rf "$REPO_DIR/.venv"
  "$PY_BIN" -m venv --without-pip "$REPO_DIR/.venv"
  curl -fsSL https://bootstrap.pypa.io/get-pip.py | "$REPO_DIR/.venv/bin/python"
fi
"$REPO_DIR/.venv/bin/pip" install --upgrade pip >/dev/null
"$REPO_DIR/.venv/bin/pip" install -e "$REPO_DIR[dev]"

mkdir -p "$HOME/.local/bin"
ln -sf "$REPO_DIR/.venv/bin/astrobox" "$HOME/.local/bin/astrobox"

echo "==> [3/5] Installing s5cmd v${S5CMD_VER} into ~/.local/bin..."
if ! command -v s5cmd >/dev/null 2>&1 && [ ! -x "$HOME/.local/bin/s5cmd" ]; then
  ARCH="$(uname -m)"
  case "$ARCH" in
    x86_64)  S5_ARCH="64bit" ;;
    aarch64) S5_ARCH="arm64" ;;
    *) echo "Unsupported arch for auto-download: $ARCH" >&2; exit 1 ;;
  esac
  curl -fsSL "https://github.com/peak/s5cmd/releases/download/v${S5CMD_VER}/s5cmd_${S5CMD_VER}_Linux-${S5_ARCH}.tar.gz" \
    | tar -xz -C "$HOME/.local/bin" s5cmd
  chmod +x "$HOME/.local/bin/s5cmd"
fi

echo "==> [4/5] Initializing AstroBox data root at ${DATA_DIR}..."
export PATH="$HOME/.local/bin:$PATH"
astrobox --data "$DATA_DIR" init
astrobox --data "$DATA_DIR" stats

if [ "$INSTALL_TAILSCALE" = "1" ]; then
  echo "==> [5/5] Installing Tailscale (requires sudo)..."
  if ! command -v tailscale >/dev/null 2>&1; then
    curl -fsSL https://tailscale.com/install.sh | sh
  fi
  echo "Run: sudo tailscale up --ssh"
else
  echo "==> [5/5] Skipping Tailscale (set INSTALL_TAILSCALE=1 to install)."
fi

cat <<EOF

AstroBox bootstrap complete!
Add ~/.local/bin to your PATH and set ASTROBOX_DATA in ~/.bashrc:
  export PATH="\$HOME/.local/bin:\$PATH"
  export ASTROBOX_DATA="${DATA_DIR}"

Recommended first-time data warm-up (~3 min index + catalog refresh):
  astrobox refresh-catalogs
  astrobox index --run-s5cmd --async
EOF
