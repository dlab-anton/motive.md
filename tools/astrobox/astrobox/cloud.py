"""Hetzner Cloud REST API lifecycle controller for AstroBox (zero external dependencies).

Enables an LLM Brain or local operator to spin up ephemeral Hetzner Cloud workers
(e.g. EU cpx52 @ $0.162/hr), attach a persistent NVMe Volume for /data/astrobox,
run AstroBox jobs over SSH, and DELETE the server when finished so compute billing
drops immediately to $0/hr while preserving the warm TESS FITS cache.

Auth: reads HCLOUD_TOKEN from environment only. Never writes or returns the token.
"""
from __future__ import annotations

import json
import os
import shlex
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HCLOUD_API = "https://api.hetzner.cloud/v1"
LABEL_SELECTOR = "managed_by=astrobox"


def _token() -> str:
    tok = os.environ.get("HCLOUD_TOKEN", "").strip()
    if not tok:
        raise RuntimeError("HCLOUD_TOKEN environment variable is not set.")
    return tok


def _api(method: str, path: str, body: dict | None = None, params: dict | None = None) -> dict:
    url = HCLOUD_API + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    headers = {
        "Authorization": f"Bearer {_token()}",
        "Accept": "application/json",
    }
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:400]
        raise RuntimeError(f"Hetzner API {method} {path} failed (HTTP {exc.code}): {detail}") from exc


def render_cloud_init(
    volume_id: int | None = None,
    mount_point: str = "/data/astrobox",
    repo_url: str = "",
    s5cmd_ver: str = "2.3.0",
) -> str:
    """Render cloud-init user-data that mounts the persistent volume and bootstraps AstroBox."""
    vol_block = ""
    if volume_id is not None:
        dev = f"/dev/disk/by-id/scsi-0HC_Volume_{volume_id}"
        vol_block = f"""  - mkdir -p {mount_point}
  - for i in $(seq 1 30); do [ -e "{dev}" ] && break; sleep 1; done
  - blkid "{dev}" || mkfs.ext4 -F "{dev}"
  - grep -q "{dev}" /etc/fstab || echo "{dev} {mount_point} ext4 discard,nofail,defaults 0 0" >> /etc/fstab
  - mount -a
"""
    else:
        vol_block = f"  - mkdir -p {mount_point}\n"

    clone_block = ""
    if repo_url:
        clone_block = f"""  - |
    if [ ! -d /opt/astrobox ]; then
      git clone {shlex.quote(repo_url)} /opt/astrobox
      ASTROBOX_DATA={shlex.quote(mount_point)} /opt/astrobox/bootstrap.sh
    fi
"""

    return f"""#cloud-config
package_update: true
packages:
  - python3
  - python3-venv
  - git
  - curl
  - rsync
write_files:
  - path: /etc/profile.d/astrobox.sh
    permissions: '0644'
    content: |
      export ASTROBOX_DATA="{mount_point}"
      export PATH="/root/.local/bin:/opt/astrobox/.venv/bin:$PATH"
runcmd:
{vol_block}  - mkdir -p /root/.local/bin
  - |
    if [ ! -x /root/.local/bin/s5cmd ]; then
      curl -fsSL "https://github.com/peak/s5cmd/releases/download/v{s5cmd_ver}/s5cmd_{s5cmd_ver}_Linux-64bit.tar.gz" \\
        | tar -xz -C /root/.local/bin s5cmd
      chmod +x /root/.local/bin/s5cmd
    fi
{clone_block}  - touch /var/run/astrobox-ready
"""


def _resolve_ssh_keys(names: list[str] | None) -> list[int]:
    keys = _api("GET", "/ssh_keys").get("ssh_keys", [])
    if not keys:
        raise RuntimeError("No SSH keys found in your Hetzner Cloud project. Add one in Hetzner Console first.")
    if not names:
        return [int(k["id"]) for k in keys]
    by_name = {k["name"]: int(k["id"]) for k in keys}
    out = []
    for nm in names:
        if nm.isdigit():
            out.append(int(nm))
        elif nm in by_name:
            out.append(by_name[nm])
        else:
            raise RuntimeError(f"Unknown Hetzner SSH key '{nm}'. Available: {sorted(by_name)}")
    return out


def ensure_volume(name: str, size_gb: int = 200, location: str = "hel1") -> dict:
    """Idempotently find or create a persistent Hetzner Cloud Volume for /data/astrobox."""
    vols = _api("GET", "/volumes", params={"name": name}).get("volumes", [])
    if vols:
        v = vols[0]
        return {
            "id": int(v["id"]),
            "name": v["name"],
            "size_gb": int(v["size"]),
            "location": v["location"]["name"],
            "attached_server": v.get("server"),
            "created": False,
        }
    res = _api(
        "POST",
        "/volumes",
        body={
            "name": name,
            "size": int(size_gb),
            "location": location,
            "format": "ext4",
            "labels": {"managed_by": "astrobox"},
        },
    )
    v = res["volume"]
    return {
        "id": int(v["id"]),
        "name": v["name"],
        "size_gb": int(v["size"]),
        "location": v["location"]["name"],
        "attached_server": v.get("server"),
        "created": True,
    }


def _find_server(name: str) -> dict | None:
    servers = _api("GET", "/servers", params={"name": name}).get("servers", [])
    return servers[0] if servers else None


def _srv_location(srv: dict) -> str | None:
    loc = srv.get("location")
    if isinstance(loc, dict) and loc.get("name"):
        return str(loc["name"])
    dc = srv.get("datacenter")
    if isinstance(dc, dict):
        dloc = dc.get("location")
        if isinstance(dloc, dict) and dloc.get("name"):
            return str(dloc["name"])
    return None


def server_list() -> dict:
    """List all AstroBox-managed Hetzner servers and volumes."""
    servers = _api("GET", "/servers", params={"label_selector": LABEL_SELECTOR}).get("servers", [])
    volumes = _api("GET", "/volumes", params={"label_selector": LABEL_SELECTOR}).get("volumes", [])
    return {
        "ok": True,
        "running_servers": len(servers),
        "servers": [
            {
                "id": int(s["id"]),
                "name": s["name"],
                "status": s["status"],
                "type": s["server_type"]["name"],
                "location": _srv_location(s),
                "ipv4": (s.get("public_net", {}).get("ipv4") or {}).get("ip"),
                "volumes": s.get("volumes") or [],
                "created": s.get("created"),
            }
            for s in servers
        ],
        "volumes": [
            {
                "id": int(v["id"]),
                "name": v["name"],
                "size_gb": int(v["size"]),
                "location": v["location"]["name"],
                "attached_server": v.get("server"),
            }
            for v in volumes
        ],
    }


def server_up(
    name: str = "astrobox-1",
    server_type: str = "cpx42",
    location: str = "hel1",
    image: str = "ubuntu-24.04",
    ssh_keys: list[str] | None = None,
    volume_name: str | None = None,
    volume_gb: int = 200,
    repo_url: str = "",
    wait_seconds: int = 90,
) -> dict:
    """Idempotently spin up an AstroBox Hetzner Cloud server with optional persistent volume."""
    existing = _find_server(name)
    if existing:
        ip = (existing.get("public_net", {}).get("ipv4") or {}).get("ip")
        return {
            "ok": True,
            "already_running": True,
            "id": int(existing["id"]),
            "name": existing["name"],
            "status": existing["status"],
            "type": existing["server_type"]["name"],
            "location": _srv_location(existing),
            "ipv4": ip,
            "ssh": f"ssh root@{ip}" if ip else None,
        }

    vol = None
    vol_ids: list[int] = []
    if volume_name:
        vol = ensure_volume(volume_name, size_gb=volume_gb, location=location)
        if vol["attached_server"] is not None:
            raise RuntimeError(
                f"Volume '{volume_name}' (id={vol['id']}) is already attached to server id={vol['attached_server']}."
            )
        vol_ids = [vol["id"]]

    key_ids = _resolve_ssh_keys(ssh_keys)
    user_data = render_cloud_init(volume_id=vol["id"] if vol else None, repo_url=repo_url)
    payload = {
        "name": name,
        "server_type": server_type,
        "location": location,
        "image": image,
        "ssh_keys": key_ids,
        "volumes": vol_ids,
        "automount": False,
        "start_after_create": True,
        "user_data": user_data,
        "labels": {"managed_by": "astrobox"},
    }
    created = _api("POST", "/servers", body=payload)
    srv = created["server"]
    srv_id = int(srv["id"])

    # Wait until Hetzner reports status == running
    deadline = time.time() + max(0, wait_seconds)
    while srv.get("status") != "running" and time.time() < deadline:
        time.sleep(2.0)
        srv = _api("GET", f"/servers/{srv_id}")["server"]

    ip = (srv.get("public_net", {}).get("ipv4") or {}).get("ip")
    return {
        "ok": True,
        "already_running": False,
        "id": srv_id,
        "name": srv["name"],
        "status": srv["status"],
        "type": srv["server_type"]["name"],
        "location": _srv_location(srv),
        "ipv4": ip,
        "volume": vol,
        "ssh": f"ssh root@{ip}" if ip else None,
        "note": "Server is billed hourly until DELETED via `astrobox cloud down`. Powering off does NOT stop billing.",
    }


def server_down(name: str = "astrobox-1", delete_volume: str | None = None) -> dict:
    """DELETE an AstroBox Hetzner server immediately to stop hourly compute billing."""
    srv = _find_server(name)
    deleted_server = False
    srv_id = None
    if srv:
        srv_id = int(srv["id"])
        # Detach any volumes cleanly first so delete never stalls
        for vid in srv.get("volumes") or []:
            try:
                _api("POST", f"/volumes/{vid}/actions/detach")
            except Exception:
                pass
        _api("DELETE", f"/servers/{srv_id}")
        deleted_server = True

    deleted_vol = False
    if delete_volume:
        vols = _api("GET", "/volumes", params={"name": delete_volume}).get("volumes", [])
        if vols:
            _api("DELETE", f"/volumes/{int(vols[0]['id'])}")
            deleted_vol = True

    return {
        "ok": True,
        "name": name,
        "server_id": srv_id,
        "deleted_server": deleted_server,
        "deleted_volume": deleted_vol,
        "billing_stopped": True,
    }


def push_local_repo(name: str, local_repo: Path, remote_dir: str = "/opt/astrobox", ssh_user: str = "root") -> dict:
    """Rsync local astrobox repo to a live Hetzner server and run bootstrap.sh (no GitHub push required)."""
    srv = _find_server(name)
    if not srv:
        raise RuntimeError(f"Server '{name}' not found.")
    ip = (srv.get("public_net", {}).get("ipv4") or {}).get("ip")
    if not ip:
        raise RuntimeError(f"Server '{name}' has no public IPv4.")
    ssh_opts = ["-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=15"]
    subprocess.run(
        [
            "rsync",
            "-az",
            "--delete",
            "--exclude=.venv",
            "--exclude=.git",
            "--exclude=__pycache__",
            "--exclude=.pytest_cache",
            "-e",
            "ssh " + " ".join(ssh_opts),
            f"{local_repo}/",
            f"{ssh_user}@{ip}:{remote_dir}/",
        ],
        check=True,
    )
    proc = subprocess.run(
        [
            "ssh",
            *ssh_opts,
            f"{ssh_user}@{ip}",
            f"ASTROBOX_DATA=/data/astrobox {shlex.quote(remote_dir)}/bootstrap.sh",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return {"ok": True, "name": name, "ipv4": ip, "remote_dir": remote_dir, "bootstrap_tail": proc.stdout.splitlines()[-8:]}


def remote_exec(name: str, remote_cmd: str, ssh_user: str = "root") -> dict:
    """Execute a command on a running AstroBox Hetzner server over SSH and parse JSON stdout if present."""
    srv = _find_server(name)
    if not srv:
        raise RuntimeError(f"Server '{name}' not found.")
    ip = (srv.get("public_net", {}).get("ipv4") or {}).get("ip")
    if not ip:
        raise RuntimeError(f"Server '{name}' has no public IPv4.")
    wrapped = f"source /etc/profile.d/astrobox.sh 2>/dev/null || true; {remote_cmd}"
    proc = subprocess.run(
        ["ssh", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=15", f"{ssh_user}@{ip}", wrapped],
        capture_output=True,
        text=True,
    )
    parsed = None
    if proc.stdout.strip():
        try:
            parsed = json.loads(proc.stdout)
        except json.JSONDecodeError:
            parsed = None
    return {
        "ok": proc.returncode == 0,
        "name": name,
        "ipv4": ip,
        "exit_code": proc.returncode,
        "result": parsed,
        "stdout": None if parsed is not None else proc.stdout[-4000:],
        "stderr": proc.stderr[-2000:] if proc.stderr else "",
    }
