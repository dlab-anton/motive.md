#!/usr/bin/env python3
"""ExoFOP-TESS High-Resolution Speckle / AO Contrast-Curve Auto-Downloader.

Queries ExoFOP-TESS file listings (`rowData10`) for a TIC target, downloads genuine
tabular speckle/AO sensitivity curves (`.dat`, `.tbl`, `.txt`, `.csv` under `Image`),
parses Gemini-8m Zorro/Alopeke, Keck2-10m NIRC2, Palomar PHARO, SOAR, and ShARCS
formats into TRICERATOPS-compatible 2-column headerless CSVs (`sep_arcsec,dmag`),
and caches both the CSV and full provenance JSON locally.

Never fabricates synthetic contrast curves when no real tabular curve exists.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any

import numpy as np
import requests

DEFAULT_CACHE_DIR = Path(os.environ.get("EXOPLANET_CONTRAST_CACHE", "contrast_cache"))
EXOFOP_TARGET_URL = "https://exofop.ipac.caltech.edu/tess/target.php?id={tic}"
EXOFOP_FILE_URL = "https://exofop.ipac.caltech.edu/tess/get_file.php?id={fid}"
ALLOWED_EXTS = (".dat", ".tbl", ".txt", ".csv")


def _sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def infer_triceratops_filter(fname: str, fdesc: str, text: str) -> tuple[str, str]:
    """Return (raw_filter_label, triceratops_filt) where triceratops_filt in {TESS,Vis,J,H,K}."""
    hdr = "\n".join(text.splitlines()[:25])
    combined = f"{fname} {fdesc} {hdr}"
    low = combined.lower()

    # Check explicit Filter = ... or wavelength: ... headers first
    m_f = re.search(r"(?:filter|band|wavelength)\s*[:=]\s*([^\n\r,;#]+)", hdr, re.I)
    raw = m_f.group(1).strip() if m_f else ""
    chk = f"{raw} {fname} {fdesc}".lower()

    if re.search(r"(?:^|[^a-z])(ks|kp|kcont|brg|br-?gamma|k-?band|2\.?1\d*um|216\d\s*nm|k)(?:[^a-z]|$)", chk) or "-k_" in fname.lower() or "_k_" in fname.lower():
        return (raw or "K"), "K"
    if re.search(r"(?:^|[^a-z])(h-?band|hcont|1\.?6\d*um|16\d\d\s*nm|h)(?:[^a-z]|$)", chk) or "-h_" in fname.lower() or "_h_" in fname.lower():
        return (raw or "H"), "H"
    if re.search(r"(?:^|[^a-z])(j-?band|jcont|1\.?2\d*um|12\d\d\s*nm|j)(?:[^a-z]|$)", chk) or "-j_" in fname.lower() or "_j_" in fname.lower():
        return (raw or "J"), "J"
    if any(k in chk for k in ("832", "880", "879", "i-band", "i'", "z'", "zs", "ic", "tess")):
        return (raw or ("832nm" if "832" in chk else "I/TESS")), "TESS"
    if any(k in chk for k in ("562", "532", "466", "692", "v-band", "r-band", "vis", "b-band")):
        return (raw or ("562nm" if "562" in chk else "Vis")), "Vis"
    # Fallback by wavelength number in nm
    m_nm = re.search(r"\b(\d{3,4})\s*nm\b", low)
    if m_nm:
        wl = int(m_nm.group(1))
        if wl >= 1900:
            return f"{wl}nm", "K"
        if wl >= 1450:
            return f"{wl}nm", "H"
        if wl >= 1050:
            return f"{wl}nm", "J"
        if wl >= 700:
            return f"{wl}nm", "TESS"
        return f"{wl}nm", "Vis"
    return (raw or "TESS"), "TESS"


def infer_instrument(fname: str, fdesc: str, text: str) -> str:
    hdr = "\n".join(text.splitlines()[:15])
    comb = f"{fname} {fdesc} {hdr}"
    for key, label in [
        ("gemini", "Gemini-8m Speckle"),
        ("zorro", "Gemini-S Zorro"),
        ("alopeke", "Gemini-N Alopeke"),
        ("keck", "Keck2-10m NIRC2"),
        ("nirc2", "Keck2-10m NIRC2"),
        ("pharo", "Palomar-5m PHARO"),
        ("soar", "SOAR-4.1m HRCam"),
        ("sharcs", "Shane-3m ShARCS"),
        ("nessi", "WIYN-3.5m NESSI"),
        ("astra", "AstraLux"),
        ("vlt", "VLT NaCo/SPHERE"),
    ]:
        if key in comb.lower():
            return label
    return "ExoFOP High-Res Imaging"


def infer_obs_date(fname: str, text: str) -> str:
    m = re.search(r"(20\d{2}-\d{2}-\d{2})", "\n".join(text.splitlines()[:15]))
    if m:
        return m.group(1)
    m2 = re.search(r"(20\d{2})(\d{2})(\d{2})", fname)
    if m2:
        return f"{m2.group(1)}-{m2.group(2)}-{m2.group(3)}"
    return ""


def parse_contrast_table(text: str) -> tuple[np.ndarray, np.ndarray] | None:
    """Parse Gemini-8m .dat, Keck2/PHARO/ShARCS .tbl, or generic 2/3-col contrast curves."""
    lines = text.splitlines()

    # Format A: Gemini-8m Zorro/Alopeke has a dedicated "# fit of angular separation..." 2-col section
    fit_idx = None
    for i, ln in enumerate(lines):
        if ln.strip().startswith("#") and "fit of angular separation" in ln.lower():
            fit_idx = i + 1
            break
    if fit_idx is not None:
        seps, dmags = [], []
        for ln in lines[fit_idx:]:
            s = ln.strip()
            if not s or s.startswith("#"):
                continue
            toks = re.split(r"[\s,]+", s)
            if len(toks) >= 2:
                try:
                    seps.append(float(toks[0]))
                    dmags.append(abs(float(toks[1])))
                except ValueError:
                    continue
        if len(seps) >= 5:
            return _clean_curve(np.array(seps, float), np.array(dmags, float))

    # Format B: Gemini-8m 4-column annulus table (r_in r_out r_center dmag)
    ann_seps, ann_dmags = [], []
    gen_seps, gen_dmags = [], []
    for ln in lines:
        s = ln.strip()
        if not s or s.startswith(("#", "|", "\\")):
            continue
        # Strip inline comments
        s = s.split("#", 1)[0].strip()
        if not s or "=" in s:
            continue
        toks = [t for t in re.split(r"[\s,]+", s) if t]
        if len(toks) < 2:
            continue
        nums: list[float] = []
        ok = True
        for t in toks[:4]:
            try:
                nums.append(float(t))
            except ValueError:
                ok = False
                break
        if not ok or len(nums) < 2:
            continue
        # Detect 4-col annulus row: r_in < r_center < r_out and r_center ~= (r_in+r_out)/2
        if len(nums) >= 4 and nums[0] < nums[2] < nums[1] and abs(nums[2] - 0.5 * (nums[0] + nums[1])) < 0.05:
            ann_seps.append(nums[2])
            ann_dmags.append(abs(nums[3]))
        else:
            gen_seps.append(nums[0])
            gen_dmags.append(abs(nums[1]))

    if len(ann_seps) >= 5 and len(gen_seps) < 5:
        return _clean_curve(np.array(ann_seps, float), np.array(ann_dmags, float))
    if len(gen_seps) >= 5:
        return _clean_curve(np.array(gen_seps, float), np.array(gen_dmags, float))
    if len(ann_seps) >= 5:
        return _clean_curve(np.array(ann_seps, float), np.array(ann_dmags, float))
    return None


def _clean_curve(seps: np.ndarray, dmags: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    m = np.isfinite(seps) & np.isfinite(dmags) & (seps >= 0.0) & (seps <= 25.0) & (dmags >= 0.0) & (dmags <= 16.0)
    seps, dmags = seps[m], dmags[m]
    if len(seps) < 5 or float(np.max(dmags)) < 1.5 or float(np.max(seps)) < 0.2:
        return None
    order = np.argsort(seps)
    seps, dmags = seps[order], dmags[order]
    # Deduplicate identical separations (keep max contrast at duplicate sep)
    u_seps: list[float] = []
    u_dmags: list[float] = []
    for s, d in zip(seps, dmags):
        if u_seps and abs(s - u_seps[-1]) < 1e-6:
            u_dmags[-1] = max(u_dmags[-1], float(d))
        else:
            u_seps.append(float(s))
            u_dmags.append(float(d))
    if len(u_seps) < 5:
        return None
    return np.array(u_seps, float), np.array(u_dmags, float)


def _score_curve(entry: dict[str, Any]) -> tuple[float, float, float, str]:
    """Rank curves by scientific constraining power for TESS blends (red/NIR > Vis, deeper > shallower)."""
    filt_bonus = {"K": 1.2, "TESS": 1.15, "H": 1.05, "J": 1.0, "Vis": 0.6}.get(entry["triceratopsFilt"], 0.5)
    d05 = float(entry.get("dmagAt0p5") or 0.0)
    d02 = float(entry.get("dmagAt0p2") or 0.0)
    score = d05 + 0.5 * d02 + filt_bonus
    return (score, float(entry.get("maxDmag") or 0.0), float(entry.get("maxSepArcsec") or 0.0), entry.get("obsDate") or "")


def fetch_exofop_contrast_curve(
    tic: str | int,
    cache_dir: Path = DEFAULT_CACHE_DIR,
    force: bool = False,
) -> dict[str, Any]:
    """Fetch, parse, cache, and select the best ExoFOP high-res contrast curve for a TIC."""
    tic_s = str(tic).strip()
    if not re.fullmatch(r"[0-9]+", tic_s):
        raise ValueError("A numeric TESS Input Catalog ID is required")
    cache_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = cache_dir / f"tic_{tic_s}_contrast.json"
    best_csv_path = cache_dir / f"tic_{tic_s}_best.csv"

    if manifest_path.exists() and not force:
        try:
            cached = json.loads(manifest_path.read_text(encoding="utf-8"))
            if not cached.get("hasTabularContrastCurve"):
                return cached
            if best_csv_path.is_file():
                return {**cached, "bestCurveCsv": str(best_csv_path)}
        except Exception:
            pass

    r = requests.get(EXOFOP_TARGET_URL.format(tic=tic_s), timeout=30)
    r.raise_for_status()
    m10 = re.search(r"var\s+rowData10\s*=\s*(\[.*?\]);", r.text, re.S)
    files = json.loads(m10.group(1)) if m10 else []

    cand_files = []
    for f in files:
        ftype = str(f.get("ftype") or "")
        fname = str(f.get("fname") or "")
        fdesc = str(f.get("fdesc") or "")
        if ftype.lower() != "image":
            continue
        if not fname.lower().endswith(ALLOWED_EXTS):
            continue
        if not any(k in (fname + " " + fdesc).lower() for k in ("sensitivity", "contrast", "curve", "limit", "plot.tbl", "ao", "speckle")):
            continue
        cand_files.append(f)

    parsed_curves: list[dict[str, Any]] = []
    for f in cand_files:
        fid = str(f.get("fid") or "").strip()
        fname = str(f.get("fname") or "")
        fdesc = str(f.get("fdesc") or "")
        if not fid:
            continue
        try:
            fr = requests.get(EXOFOP_FILE_URL.format(fid=fid), timeout=30)
            fr.raise_for_status()
            raw_bytes = fr.content
            text = raw_bytes.decode("utf-8", errors="replace")
        except Exception:
            continue
        parsed = parse_contrast_table(text)
        if parsed is None:
            continue
        seps, dmags = parsed
        raw_filt, tri_filt = infer_triceratops_filter(fname, fdesc, text)
        inst = infer_instrument(fname, fdesc, text)
        obs_date = infer_obs_date(fname, text)

        def _interp(x: float) -> float | None:
            if float(seps[0]) <= x <= float(seps[-1]):
                return round(float(np.interp(x, seps, dmags)), 3)
            return None

        entry = {
            "exofopFid": fid,
            "fileName": fname,
            "description": fdesc[:160],
            "instrument": inst,
            "obsDate": obs_date,
            "rawFilter": raw_filt,
            "triceratopsFilt": tri_filt,
            "nPoints": int(len(seps)),
            "minSepArcsec": round(float(seps[0]), 4),
            "maxSepArcsec": round(float(seps[-1]), 4),
            "dmagAt0p2": _interp(0.2),
            "dmagAt0p5": _interp(0.5),
            "dmagAt1p0": _interp(1.0),
            "maxDmag": round(float(np.max(dmags)), 3),
            "rawSha256": _sha256_bytes(raw_bytes),
            "_seps": seps,
            "_dmags": dmags,
        }
        parsed_curves.append(entry)

    out: dict[str, Any] = {
        "ticId": tic_s,
        "source": "ExoFOP-TESS rowData10 Image sensitivity tables",
        "hasTabularContrastCurve": False,
        "nCurvesFound": len(parsed_curves),
        "bestCurveCsv": None,
        "bestCurve": None,
        "allCurves": [],
    }

    if parsed_curves:
        parsed_curves.sort(key=_score_curve, reverse=True)
        best = parsed_curves[0]
        seps_b, dmags_b = best["_seps"], best["_dmags"]
        csv_lines = [f"{s:.6f},{d:.6f}" for s, d in zip(seps_b, dmags_b)]
        best_csv_path.write_text("\n".join(csv_lines) + "\n", encoding="utf-8")
        out["hasTabularContrastCurve"] = True
        out["bestCurveCsv"] = str(best_csv_path)
        out["bestCurve"] = {k: v for k, v in best.items() if not k.startswith("_")}
        out["allCurves"] = [{k: v for k, v in c.items() if not k.startswith("_")} for c in parsed_curves]

    manifest_path.write_text(json.dumps(out, indent=2), encoding="utf-8")
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description="Auto-download & parse ExoFOP speckle/AO contrast curves for TRICERATOPS.")
    ap.add_argument("--tic", default="", help="Single TIC ID.")
    ap.add_argument("--tics", default="", help="Comma-separated TIC IDs.")
    ap.add_argument("--cache-dir", default=str(DEFAULT_CACHE_DIR))
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()

    tics = []
    if args.tic:
        tics.append(args.tic.strip())
    if args.tics:
        tics.extend([t.strip() for t in args.tics.split(",") if t.strip()])
    if not tics:
        ap.error("Provide --tic or --tics")

    cache_dir = Path(args.cache_dir)
    for tic in tics:
        res = fetch_exofop_contrast_curve(tic, cache_dir=cache_dir, force=args.force)
        if res["hasTabularContrastCurve"]:
            b = res["bestCurve"]
            print(
                f"[CONTRAST] TIC {tic:10s} FOUND ({res['nCurvesFound']} curves) -> "
                f"{b['instrument']} ({b['rawFilter']} -> TRICERATOPS:{b['triceratopsFilt']}, "
                f"dmag@0.5\"={b['dmagAt0p5']}, max={b['maxDmag']} @ {b['maxSepArcsec']}\") fid={b['exofopFid']}",
                flush=True,
            )
        else:
            print(f"[CONTRAST] TIC {tic:10s} NONE (no tabular ExoFOP contrast curve)", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
