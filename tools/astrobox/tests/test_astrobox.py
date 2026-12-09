"""Self-contained offline unit and integration tests for AstroBox v0.1."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

from astrobox.cache import (
    cached_sha256,
    fetch_spoc_product,
    harvest_fits,
    import_s5cmd_index,
    index_lookup_key,
    index_lookup_sectors,
    init_storage,
    storage_stats,
)
from astrobox.config import AstroBoxPaths
from astrobox.pipelines.bls_scan import scan_host_arrays, transit_mask
from astrobox.pipelines.deep_vet import deep_vet_arrays
from astrobox.pipelines.forensic import audit_arrays


def _make_synthetic_sectors(
    period: float = 3.25,
    t0: float = 2459001.2,
    dur_h: float = 2.4,
    depth_ppm: float = 1200.0,
    sinusoid_ppm: float = 0.0,
    seed: int = 42,
) -> list[dict]:
    rng = np.random.default_rng(seed)
    dur = dur_h / 24.0
    sectors = []
    for idx, sec in enumerate((20, 40, 60)):
        t_start = 2459000.0 + idx * 180.0
        t = np.arange(t_start, t_start + 25.0, 2.0 / 1440.0)
        noise = rng.normal(0.0, 250e-6, size=len(t))
        flux = np.ones_like(t) + noise
        if sinusoid_ppm > 0:
            flux -= (sinusoid_ppm * 1e-6) * np.cos(2.0 * np.pi * (t - t0) / period)
        if depth_ppm > 0:
            in_tr = transit_mask(t, period, t0, dur)
            flux[in_tr] -= depth_ppm * 1e-6
        sectors.append(
            {
                "sector": sec,
                "uri": f"mast:TESS/product/synth-s{sec:04d}_lc.fits",
                "sha256": "0" * 64,
                "time": t,
                "pdcsap": flux * 10000.0,
                "err": np.full_like(t, 250e-6 * 10000.0),
                "sap": (flux + rng.normal(0.0, 80e-6, size=len(t))) * 10000.0,
                "bkg": np.full_like(t, 50.0) + rng.normal(0.0, 2.0, size=len(t)),
                "c1": np.full_like(t, 500.0) + rng.normal(0.0, 0.002, size=len(t)),
                "c2": np.full_like(t, 500.0) + rng.normal(0.0, 0.002, size=len(t)),
            }
        )
    return sectors


def test_blas_threads_locked():
    assert os.environ.get("OPENBLAS_NUM_THREADS") == "1"
    assert os.environ.get("OMP_NUM_THREADS") == "1"


def test_cache_init_harvest_index_and_lookup(tmp_path: Path):
    paths = AstroBoxPaths(tmp_path / "data")
    assert init_storage(paths)["ok"] is True

    # Create a dummy SPOC FITS file to harvest
    src = tmp_path / "incoming"
    src.mkdir()
    fn = "tess2024001000000-s0074-0000000261136679-0270-s_lc.fits"
    f = src / fn
    f.write_bytes(b"SYNTH_FITS_PAYLOAD_" * 100)

    hres = harvest_fits(paths, src, move=False)
    assert hres["added"] == 1
    got = fetch_spoc_product(paths, "261136679", 74, "_lc.fits")
    assert got is not None
    uri, raw, dig, hit = got
    assert hit is True
    assert uri == f"mast:TESS/product/{fn}"
    assert dig == cached_sha256(raw)

    # Import s5cmd listing into SQLite index
    keys = tmp_path / "keys.txt"
    keys.write_text(
        f"2024/02/01 00:00:00  2000000  s3://stpubdata/tess/public/tid/s0074/0000/0002/6113/6679/{fn}\n"
        "2024/03/01 00:00:00  2000000  s3://stpubdata/tess/public/tid/s0075/0000/0002/6113/6679/"
        "tess2024030000000-s0075-0000000261136679-0271-s_lc.fits\n",
        encoding="utf-8",
    )
    ires = import_s5cmd_index(paths, keys)
    assert ires["indexed_rows"] == 2
    assert index_lookup_sectors(paths, ["261136679"]) == {"261136679": [74, 75]}
    assert index_lookup_key(paths, "261136679", 75).endswith("s0075-0000000261136679-0271-s_lc.fits")

    st = storage_stats(paths)
    assert st["spoc_lc_files"] == 1
    assert st["index_rows"] == 2


def test_bls_scan_recovers_injected_planet():
    secs = _make_synthetic_sectors(period=3.25, t0=2459001.2, dur_h=2.4, depth_ppm=1200.0)
    res = scan_host_arrays("9990001", "SYNTH.01", secs, kpls=[], mode="standard", pmin=1.0, pmax=10.0, max_periods=8000)
    assert res["status"] == "PROMISING", f"Unexpected scan result: {res}"
    assert abs(res["peak"]["P"] - 3.25) < 0.005
    assert res["vet"]["snr"] >= 15.0


def test_forensic_passes_box_and_rejects_sinusoid():
    clean = _make_synthetic_sectors(period=3.25, t0=2459001.2, dur_h=2.4, depth_ppm=1200.0, sinusoid_ppm=0.0)
    r_clean = audit_arrays("9990001", 3.25, 2459001.2, 2.4, clean)
    assert r_clean["ok"] is True
    assert r_clean["verdict"] == "PASS_FOR_DEEP_VET", f"Clean transit rejected: {r_clean}"
    assert r_clean["oot_48bin_max_abs_z"] < 4.0

    wave = _make_synthetic_sectors(period=0.41, t0=2459000.5, dur_h=1.2, depth_ppm=0.0, sinusoid_ppm=1000.0)
    r_wave = audit_arrays("9990002", 0.41, 2459000.5, 1.2, wave)
    assert r_wave["ok"] is True
    assert r_wave["verdict"] == "REJECT"
    assert any("SINUSOIDAL_OOT" in r for r in r_wave["reasons"])


def test_deep_vet_local_linear_and_loso():
    secs = _make_synthetic_sectors(period=3.25, t0=2459001.2, dur_h=2.4, depth_ppm=1200.0)
    res = deep_vet_arrays("9990001", 3.25, 2459001.2, 2.4, secs)
    assert res["ok"] is True
    assert abs(res["pdc"]["dep_ppm"] - 1200.0) < 120.0
    assert res["pdc"]["snr"] > 15.0
    assert res["pdc"]["oe_sigma"] < 3.0
    assert res["loso_min_snr"] > 10.0
    assert len(res["per_sector"]) == 3


def test_cli_sync_and_async_job_lifecycle(tmp_path: Path):
    data_root = tmp_path / "ab-data"
    # Sync init via CLI
    p1 = subprocess.run(
        [sys.executable, "-m", "astrobox.cli", "--data", str(data_root), "init"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert json.loads(p1.stdout)["ok"] is True

    # Detached async job (import-index via --async)
    keys = tmp_path / "k.txt"
    keys.write_text(
        "2024/02/01 00:00:00 2000000 s3://stpubdata/tess/public/tid/s0074/0000/0002/6113/6679/"
        "tess2024001000000-s0074-0000000261136679-0270-s_lc.fits\n",
        encoding="utf-8",
    )
    p2 = subprocess.run(
        [sys.executable, "-m", "astrobox.cli", "--data", str(data_root), "index", "--from-s5cmd", str(keys), "--async"],
        capture_output=True,
        text=True,
        check=True,
    )
    job = json.loads(p2.stdout)
    assert job["ok"] is True and job["job_id"].startswith("index-")

    # Poll until completed
    deadline = time.time() + 15.0
    st = {}
    while time.time() < deadline:
        ps = subprocess.run(
            [sys.executable, "-m", "astrobox.cli", "--data", str(data_root), "status", job["job_id"]],
            capture_output=True,
            text=True,
            check=True,
        )
        st = json.loads(ps.stdout)
        if st["status"] in ("COMPLETED", "FAILED"):
            break
        time.sleep(0.25)
    assert st["status"] == "COMPLETED", f"Async job did not complete cleanly: {st}"

    pr = subprocess.run(
        [sys.executable, "-m", "astrobox.cli", "--data", str(data_root), "result", job["job_id"]],
        capture_output=True,
        text=True,
        check=True,
    )
    res = json.loads(pr.stdout)
    assert res["ok"] is True
    assert res["result"]["indexed_rows"] == 1


def test_cloud_lifecycle_mocked_hetzner_api(monkeypatch):
    from astrobox import cloud

    monkeypatch.setenv("HCLOUD_TOKEN", "secret_test_token_never_leak")
    calls = []
    state = {"servers": {}, "volumes": {}}

    def fake_api(method, path, body=None, params=None):
        calls.append((method, path, body, params))
        if method == "GET" and path == "/ssh_keys":
            return {"ssh_keys": [{"id": 101, "name": "dev-key"}]}
        if method == "GET" and path == "/volumes":
            if params and "name" in params:
                v = state["volumes"].get(params["name"])
                return {"volumes": [v] if v else []}
            return {"volumes": list(state["volumes"].values())}
        if method == "POST" and path == "/volumes":
            v = {"id": 5001, "name": body["name"], "size": body["size"], "location": {"name": body["location"]}, "server": None}
            state["volumes"][body["name"]] = v
            return {"volume": v}
        if method == "DELETE" and path == "/volumes/5001":
            state["volumes"].pop("astrobox-data", None)
            return {}
        if method == "GET" and path == "/servers":
            if params and "name" in params:
                s = state["servers"].get(params["name"])
                return {"servers": [s] if s else []}
            return {"servers": list(state["servers"].values())}
        if method == "POST" and path == "/servers":
            s = {
                "id": 9001,
                "name": body["name"],
                "status": "running",
                "server_type": {"name": body["server_type"]},
                "datacenter": {"location": {"name": body["location"]}},
                "public_net": {"ipv4": {"ip": "203.0.113.42"}},
                "volumes": body.get("volumes", []),
                "created": "2026-12-09T10:00:00+00:00",
            }
            state["servers"][body["name"]] = s
            for vid in body.get("volumes", []):
                for v in state["volumes"].values():
                    if v["id"] == vid:
                        v["server"] = 9001
            return {"server": s}
        if method == "POST" and path == "/volumes/5001/actions/detach":
            if "astrobox-data" in state["volumes"]:
                state["volumes"]["astrobox-data"]["server"] = None
            return {}
        if method == "DELETE" and path == "/servers/9001":
            state["servers"].pop("astrobox-1", None)
            return {}
        raise AssertionError(f"Unhandled API call: {method} {path}")

    monkeypatch.setattr(cloud, "_api", fake_api)

    # 1. Spin up creates persistent volume + server with volume mount in cloud-init
    up1 = cloud.server_up(name="astrobox-1", server_type="cpx52", location="fsn1", volume_name="astrobox-data", volume_gb=200)
    assert up1["ok"] is True and up1["already_running"] is False
    assert up1["ipv4"] == "203.0.113.42"
    assert up1["volume"]["id"] == 5001
    assert "secret_test_token_never_leak" not in json.dumps(up1)
    post_srv = [c for c in calls if c[0] == "POST" and c[1] == "/servers"][0]
    assert "scsi-0HC_Volume_5001" in post_srv[2]["user_data"]

    # 2. Idempotent second `up` does not double-create
    up2 = cloud.server_up(name="astrobox-1")
    assert up2["already_running"] is True

    # 3. Status lists 1 server and 1 volume
    st = cloud.server_list()
    assert st["running_servers"] == 1
    assert len(st["volumes"]) == 1

    # 4. Down deletes server, preserves persistent volume by default
    dn = cloud.server_down(name="astrobox-1")
    assert dn["deleted_server"] is True
    assert dn["deleted_volume"] is False
    assert dn["billing_stopped"] is True
    st2 = cloud.server_list()
    assert st2["running_servers"] == 0
    assert len(st2["volumes"]) == 1

