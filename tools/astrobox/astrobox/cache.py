"""Persistent sector-sharded TESS FITS/TPF cache, SHA-256 sidecars, and SQLite S3 index."""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Iterable

from .config import AstroBoxPaths

S3_BASE = "https://stpubdata.s3.amazonaws.com/"
MAST_DL = "https://mast.stsci.edu/api/v0.1/Download/file?uri="
LC_RE = re.compile(r"tess\d+-s(\d{4})-(\d{16})-\d+-s_lc\.fits$")
TPF_RE = re.compile(r"tess\d+-s(\d{4})-(\d{16})-\d+-s_tp\.fits$")


def init_storage(paths: AstroBoxPaths) -> dict:
    paths.ensure_dirs()
    with sqlite3.connect(paths.spoc_index_db) as cn:
        cn.execute(
            "CREATE TABLE IF NOT EXISTS spoc_lc ("
            "tic INTEGER NOT NULL, sector INTEGER NOT NULL, s3_key TEXT NOT NULL, "
            "PRIMARY KEY (tic, sector))"
        )
        cn.execute("CREATE INDEX IF NOT EXISTS idx_spoc_lc_tic ON spoc_lc(tic)")
    with sqlite3.connect(paths.jobs_db) as cn:
        cn.execute(
            "CREATE TABLE IF NOT EXISTS jobs ("
            "id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL, "
            "pid INTEGER, created_utc TEXT NOT NULL, started_utc TEXT, finished_utc TEXT, "
            "exit_code INTEGER, cmd_json TEXT NOT NULL, log_path TEXT NOT NULL, "
            "result_path TEXT NOT NULL, error TEXT)"
        )
    return {"ok": True, "data_root": str(paths.root)}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def cached_sha256(path: Path) -> str:
    sidecar = path.with_name(path.name + ".sha256")
    if sidecar.exists():
        val = sidecar.read_text(encoding="utf-8").strip()
        if len(val) == 64:
            return val
    digest = sha256_file(path)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.sha")
    try:
        tmp.write_text(digest + "\n", encoding="utf-8")
        os.replace(tmp, sidecar)
    except OSError:
        tmp.unlink(missing_ok=True)
    return digest


def index_lookup_key(paths: AstroBoxPaths, tic: str | int, sector: int) -> str | None:
    if not paths.spoc_index_db.exists():
        return None
    try:
        with sqlite3.connect(f"file:{paths.spoc_index_db}?mode=ro", uri=True, timeout=5) as cn:
            row = cn.execute(
                "SELECT s3_key FROM spoc_lc WHERE tic=? AND sector=? LIMIT 1",
                (int(tic), int(sector)),
            ).fetchone()
            return row[0] if row else None
    except Exception:
        return None


def index_lookup_sectors(paths: AstroBoxPaths, tics: Iterable[str | int]) -> dict[str, list[int]]:
    tic_ints = sorted({int(t) for t in tics})
    out: dict[str, list[int]] = {str(t): [] for t in tic_ints}
    if not paths.spoc_index_db.exists() or not tic_ints:
        return out
    with sqlite3.connect(f"file:{paths.spoc_index_db}?mode=ro", uri=True, timeout=5) as cn:
        for i in range(0, len(tic_ints), 500):
            chunk = tic_ints[i : i + 500]
            q = ",".join("?" for _ in chunk)
            for tic, sec in cn.execute(
                f"SELECT tic, sector FROM spoc_lc WHERE tic IN ({q}) ORDER BY sector",
                chunk,
            ):
                out[str(tic)].append(int(sec))
    return out


def fetch_spoc_product(
    paths: AstroBoxPaths,
    tic: str | int,
    sector: int,
    suffix: str = "_lc.fits",
) -> tuple[str, Path, str, bool] | None:
    """Return (mast_uri, local_path, sha256, cache_hit) for a SPOC product (_lc.fits, _tp.fits, _fast-lc.fits)."""
    base_dir = paths.spoc_tpf if suffix == "_tp.fits" else paths.spoc_lc
    t16 = f"{int(tic):016d}"
    sdir = base_dir / f"s{int(sector):04d}"
    sdir.mkdir(parents=True, exist_ok=True)

    # 1. Local cache check (zero network calls on hit)
    hits = sorted(sdir.glob(f"tess*-s{int(sector):04d}-{t16}-*-s{suffix}"))
    if len(hits) == 1 and hits[0].stat().st_size > 1000:
        fn = hits[0].name
        return (f"mast:TESS/product/{fn}", hits[0], cached_sha256(hits[0]), True)

    # 2. Fast SQLite S3 key lookup (avoids S3 list-type=2 XML request)
    key = index_lookup_key(paths, tic, int(sector)) if suffix == "_lc.fits" else None
    if not key:
        prefix = f"tess/public/tid/s{int(sector):04d}/{t16[:4]}/{t16[4:8]}/{t16[8:12]}/{t16[12:16]}/"
        xb = None
        for _ in range(3):
            try:
                xb = urllib.request.urlopen(f"{S3_BASE}?list-type=2&prefix={prefix}", timeout=25).read()
                break
            except Exception:
                pass
        if not xb:
            return None
        ks = sorted(
            e.text
            for e in ET.fromstring(xb).findall(".//{http://s3.amazonaws.com/doc/2006-03-01/}Key")
            if e.text and e.text.endswith(f"-s{suffix}")
        )
        if len(ks) != 1:
            return None
        key = ks[0]

    fn = key.split("/")[-1]
    raw = sdir / fn
    uri = f"mast:TESS/product/{fn}"
    if not raw.exists() or raw.stat().st_size <= 1000:
        tmp = sdir / f".{fn}.{os.getpid()}.tmp"
        for url in (S3_BASE + key, MAST_DL + uri):
            for _ in range(3):
                try:
                    data = urllib.request.urlopen(url, timeout=90).read()
                    if len(data) > 1000:
                        tmp.write_bytes(data)
                        os.replace(tmp, raw)
                        break
                except Exception:
                    tmp.unlink(missing_ok=True)
            if raw.exists() and raw.stat().st_size > 1000:
                break
    if not raw.exists() or raw.stat().st_size <= 1000:
        return None
    return (uri, raw, cached_sha256(raw), False)


def harvest_fits(paths: AstroBoxPaths, src_dir: Path, move: bool = False) -> dict:
    """Ingest existing local *_lc.fits / *_tp.fits into the persistent sector-sharded cache."""
    init_storage(paths)
    added, skipped = 0, 0
    for pattern, regex, target_root in (
        ("*_lc.fits", LC_RE, paths.spoc_lc),
        ("*_tp.fits", TPF_RE, paths.spoc_tpf),
    ):
        for f in src_dir.rglob(pattern):
            m = regex.search(f.name)
            if not m or f.stat().st_size <= 1000:
                continue
            sec = int(m.group(1))
            dst = target_root / f"s{sec:04d}" / f.name
            dst.parent.mkdir(parents=True, exist_ok=True)
            if dst.exists() and dst.stat().st_size == f.stat().st_size:
                skipped += 1
            else:
                tmp = dst.with_name(f".{dst.name}.{os.getpid()}.tmp")
                if move:
                    shutil.move(str(f), str(tmp))
                else:
                    shutil.copy2(str(f), str(tmp))
                os.replace(tmp, dst)
                added += 1
            cached_sha256(dst)
    return {"ok": True, "src": str(src_dir), "added": added, "already_cached": skipped}


def refresh_catalogs(paths: AstroBoxPaths) -> dict:
    """Refresh NASA Exoplanet Archive toi/pscomppars and ExoFOP CTOI tables (~10 MB)."""
    init_storage(paths)
    saved: dict[str, dict] = {}
    queries = {
        "toi.json": (
            "SELECT tid,toi,tfopwg_disp,st_tmag,st_teff,st_rad,st_logg,st_dist,"
            "pl_orbper,pl_tranmid,pl_trandurh,pl_trandep FROM toi WHERE tid IS NOT NULL"
        ),
        "pscomppars.json": (
            "SELECT tic_id,pl_name,hostname,tran_flag,rv_flag,pl_orbper,pl_tranmid,"
            "pl_trandur,pl_rade,sy_tmag,st_teff,st_rad,st_logg,sy_dist "
            "FROM pscomppars WHERE tic_id IS NOT NULL"
        ),
    }
    for fn, sql in queries.items():
        url = "https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=" + urllib.parse.quote(sql) + "&format=json"
        data = urllib.request.urlopen(url, timeout=120).read()
        tmp = paths.catalogs / f".{fn}.{os.getpid()}.tmp"
        tmp.write_bytes(data)
        os.replace(tmp, paths.catalogs / fn)
        saved[fn] = {"bytes": len(data), "rows": len(json.loads(data.decode("utf-8")))}
    ctoi_url = "https://exofop.ipac.caltech.edu/tess/download_ctoi.php?sort=ctoi&output=csv"
    cdata = urllib.request.urlopen(ctoi_url, timeout=120).read()
    tmp = paths.catalogs / f".ctois.{os.getpid()}.tmp"
    tmp.write_bytes(cdata)
    os.replace(tmp, paths.catalogs / "ctois.csv")
    saved["ctois.csv"] = {"bytes": len(cdata), "lines": cdata.count(b"\n")}
    return {"ok": True, "catalogs": saved}


def import_s5cmd_index(paths: AstroBoxPaths, keys_file: Path) -> dict:
    """Import `s5cmd --no-sign-request ls 's3://stpubdata/tess/public/tid/*_lc.fits'` output."""
    init_storage(paths)
    rows: list[tuple[int, int, str]] = []
    with keys_file.open("r", encoding="utf-8", errors="ignore") as f:
        for line in f:
            parts = line.strip().split()
            if not parts:
                continue
            key = parts[-1].removeprefix("s3://stpubdata/")
            m = LC_RE.search(key)
            if m:
                rows.append((int(m.group(2)), int(m.group(1)), key))
    with sqlite3.connect(paths.spoc_index_db) as cn:
        cn.executemany(
            "INSERT OR REPLACE INTO spoc_lc (tic, sector, s3_key) VALUES (?, ?, ?)",
            rows,
        )
    return {"ok": True, "indexed_rows": len(rows), "db": str(paths.spoc_index_db)}


def run_s5cmd_index(paths: AstroBoxPaths, sector: int | None = None) -> dict:
    """Invoke `s5cmd --no-sign-request ls` directly and populate spoc_index.sqlite."""
    s5 = shutil.which("s5cmd")
    if not s5:
        raise RuntimeError("s5cmd not found in PATH. Run bootstrap.sh or install s5cmd into ~/.local/bin.")
    init_storage(paths)
    pattern = (
        f"s3://stpubdata/tess/public/tid/s{sector:04d}/*/*/*/*/*_lc.fits"
        if sector is not None
        else "s3://stpubdata/tess/public/tid/*/*/*/*/*/*_lc.fits"
    )
    keys_file = paths.catalogs / (f"spoc_lc_s{sector:04d}.txt" if sector is not None else "spoc_lc_keys.txt")
    with keys_file.open("w", encoding="utf-8") as out:
        proc = subprocess.run([s5, "--no-sign-request", "ls", pattern], stdout=out, stderr=subprocess.PIPE, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"s5cmd ls failed (rc={proc.returncode}): {proc.stderr.strip()}")
    res = import_s5cmd_index(paths, keys_file)
    res["keys_file"] = str(keys_file)
    return res


def sync_cohort_s5cmd(
    paths: AstroBoxPaths,
    cohort_json: Path,
    out_txt: Path | None = None,
    execute: bool = False,
    numworkers: int = 32,
) -> dict:
    """Generate (and optionally run) an s5cmd bulk prefetch for all uncached SPOC _lc.fits in a cohort."""
    if not paths.spoc_index_db.exists():
        raise RuntimeError(f"Missing {paths.spoc_index_db}. Run `astrobox index --run-s5cmd` first.")
    cohort = json.loads(cohort_json.read_text(encoding="utf-8"))
    tics = sorted({int(x["tic"]) for x in cohort})
    lines: list[str] = []
    cached = 0
    with sqlite3.connect(f"file:{paths.spoc_index_db}?mode=ro", uri=True) as cn:
        for i in range(0, len(tics), 500):
            chunk = tics[i : i + 500]
            q = ",".join("?" for _ in chunk)
            for tic, sec, key in cn.execute(
                f"SELECT tic, sector, s3_key FROM spoc_lc WHERE tic IN ({q})", chunk
            ):
                fn = key.split("/")[-1]
                dst = paths.spoc_lc / f"s{sec:04d}" / fn
                if dst.exists() and dst.stat().st_size > 1000:
                    cached += 1
                else:
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    lines.append(f"cp s3://stpubdata/{key} {dst}")
    batch_file = out_txt or (paths.catalogs / f"sync_{cohort_json.stem}.s5cmd")
    batch_file.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
    res = {
        "ok": True,
        "cohort": str(cohort_json),
        "tics": len(tics),
        "already_cached": cached,
        "to_download": len(lines),
        "batch_file": str(batch_file),
        "executed": False,
    }
    if execute and lines:
        s5 = shutil.which("s5cmd")
        if not s5:
            raise RuntimeError("s5cmd not found in PATH.")
        proc = subprocess.run(
            [s5, "--no-sign-request", "--numworkers", str(numworkers), "run", str(batch_file)],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"s5cmd run failed (rc={proc.returncode}): {proc.stderr[-500:]}")
        res["executed"] = True
    return res


def storage_stats(paths: AstroBoxPaths) -> dict:
    def _dir_stats(d: Path, glob_pat: str) -> tuple[int, int]:
        if not d.exists():
            return 0, 0
        cnt, sz = 0, 0
        for p in d.rglob(glob_pat):
            if p.is_file():
                cnt += 1
                sz += p.stat().st_size
        return cnt, sz

    n_lc, b_lc = _dir_stats(paths.spoc_lc, "*_lc.fits")
    n_tpf, b_tpf = _dir_stats(paths.spoc_tpf, "*_tp.fits")
    n_idx = 0
    if paths.spoc_index_db.exists():
        with sqlite3.connect(f"file:{paths.spoc_index_db}?mode=ro", uri=True) as cn:
            n_idx = int(cn.execute("SELECT COUNT(*) FROM spoc_lc").fetchone()[0])
    disk = shutil.disk_usage(paths.root if paths.root.exists() else Path.home())
    return {
        "ok": True,
        "data_root": str(paths.root),
        "spoc_lc_files": n_lc,
        "spoc_lc_gb": round(b_lc / 1e9, 3),
        "spoc_tpf_files": n_tpf,
        "spoc_tpf_gb": round(b_tpf / 1e9, 3),
        "index_rows": n_idx,
        "s5cmd_available": bool(shutil.which("s5cmd")),
        "cpu_threads": os.cpu_count() or 1,
        "disk_free_gb": round(disk.free / 1e9, 2),
        "disk_total_gb": round(disk.total / 1e9, 2),
    }
