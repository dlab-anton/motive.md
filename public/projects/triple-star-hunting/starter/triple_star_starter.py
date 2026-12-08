#!/usr/bin/env python3
"""Minimal reproducible TESS eclipsing-binary masking, O-C ETV, and residual-dip starter
for Motive's triple-star-hunting pilot (motive.triple-star.evidence.v1).

Downloads a public MAST TESS SPOC 2-minute light curve, measures individual primary
eclipse mid-times (O-C), masks inner-binary primary and secondary eclipses, searches
masked residuals for extra dips in PDCSAP and SAP, and writes a bounded evidence JSON.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from astropy.io import fits

SCRIPT_VERSION = "1.0.0"
EVIDENCE_FORMAT = "motive.triple-star.evidence.v1"
PROTOCOL_VERSION = "motive.triple-star-hunting.pilot.v1"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def mast_invoke(req: dict) -> dict:
    url = "https://mast.stsci.edu/api/v0/invoke"
    body = urllib.parse.urlencode({"request": json.dumps(req)}).encode("utf-8")
    request = urllib.request.Request(url, data=body, headers={"User-Agent": "motive-triple-star-starter/1.0"})
    with urllib.request.urlopen(request, timeout=45) as resp:
        return json.loads(resp.read().decode("utf-8"))


def find_spoc_lc(tic: str, sector: int) -> tuple[str, str]:
    obs = mast_invoke({
        "service": "Mast.Caom.Filtered",
        "format": "json",
        "params": {
            "columns": "obsid,obs_id,provenance_name,sequence_number,t_exptime",
            "filters": [
                {"paramName": "target_name", "values": [tic]},
                {"paramName": "provenance_name", "values": ["SPOC"]},
                {"paramName": "sequence_number", "values": [str(sector)]},
                {"paramName": "dataproduct_type", "values": ["timeseries"]},
            ],
        },
    })
    rows = [r for r in obs.get("data", []) if int(round(float(r.get("t_exptime") or 0))) == 120]
    if not rows:
        raise RuntimeError(f"No 2-minute SPOC light curve found on MAST for TIC {tic} Sector {sector}.")
    prods = mast_invoke({
        "service": "Mast.Caom.Products",
        "format": "json",
        "params": {"obsid": str(rows[0]["obsid"])},
    })
    for prod in prods.get("data", []):
        fn = str(prod.get("productFilename") or "")
        if fn.endswith("_lc.fits"):
            return str(prod["dataURI"]), fn
    raise RuntimeError(f"No _lc.fits product found for TIC {tic} Sector {sector}.")


def download_mast_uri(uri: str, dest: Path) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not dest.exists():
        dl_url = f"https://mast.stsci.edu/api/v0.1/Download/file?uri={urllib.parse.quote(uri)}"
        req = urllib.request.Request(dl_url, headers={"User-Agent": "motive-triple-star-starter/1.0"})
        with urllib.request.urlopen(req, timeout=120) as resp:
            dest.write_bytes(resp.read())
    return dest


def robust_sigma(x: np.ndarray) -> float:
    if len(x) < 3:
        return float("nan")
    med = float(np.median(x))
    return float(1.4826 * np.median(np.abs(x - med)))


def measure_primary_etvs(t: np.ndarray, flux: np.ndarray, period: float, t0: float, dur_d: float) -> tuple[list[float], list[float], float]:
    """Return (eclipse_times_bjd, o_minus_c_minutes, median_primary_depth_ppm)."""
    k_min = int(math.floor((float(t.min()) - t0) / period)) - 1
    k_max = int(math.ceil((float(t.max()) - t0) / period)) + 1
    e_times: list[float] = []
    oc_min: list[float] = []
    depths: list[float] = []
    half_win = max(0.75 * dur_d, 0.04)
    for k in range(k_min, k_max + 1):
        tc_pred = t0 + k * period
        in_win = np.abs(t - tc_pred) <= half_win
        oot = (np.abs(t - tc_pred) >= 1.2 * dur_d) & (np.abs(t - tc_pred) <= 3.0 * dur_d)
        if int(np.sum(in_win)) < 15 or int(np.sum(oot)) < 20:
            continue
        bl = float(np.median(flux[oot]))
        dip = bl - flux[in_win]
        ti = t[in_win]
        peak_idx = int(np.argmax(dip))
        peak_val = float(dip[peak_idx])
        if peak_val <= 0:
            continue
        # Flux-deficit weighted centroid inside top 50% of eclipse trough
        core = dip >= 0.4 * peak_val
        if int(np.sum(core)) < 5:
            continue
        w = dip[core]
        tc_meas = float(np.sum(ti[core] * w) / np.sum(w))
        e_times.append(tc_meas)
        oc_min.append((tc_meas - tc_pred) * 1440.0)
        depths.append(peak_val * 1e6)
    med_depth = float(np.median(depths)) if depths else 0.0
    return e_times, oc_min, med_depth


def scan_masked_residuals(
    t: np.ndarray,
    pdc: np.ndarray,
    sap: np.ndarray,
    period: float,
    t0: float,
    dur_d: float,
    mask_factor: float,
    sec_phase: float,
    snr_thresh: float,
) -> list[dict]:
    """Mask inner-binary primary & secondary eclipses and find contiguous residual dips."""
    ph_pri = ((t - t0 + 0.5 * period) % period) - 0.5 * period
    ph_sec = ((t - (t0 + sec_phase * period) + 0.5 * period) % period) - 0.5 * period
    keep = (np.abs(ph_pri) > mask_factor * 0.5 * dur_d) & (np.abs(ph_sec) > mask_factor * 0.5 * dur_d)
    tm, pm, sm = t[keep], pdc[keep], sap[keep]
    if len(tm) < 100:
        return []

    # Sliding 4-hour boxcar dip scan on masked residuals
    box_d = 4.0 / 24.0
    grid = np.arange(float(tm.min()) + 0.25, float(tm.max()) - 0.25, 0.04)
    hits: list[tuple[float, float, float, float, float]] = []
    for tg in grid:
        in_b = np.abs(tm - tg) <= 0.5 * box_d
        oot = (np.abs(tm - tg) >= 1.5 * box_d) & (np.abs(tm - tg) <= 6.0 * box_d)
        if int(np.sum(in_b)) < 25 or int(np.sum(oot)) < 60:
            continue
        bl_p = float(np.median(pm[oot]))
        dep_p = (bl_p - float(np.median(pm[in_b]))) * 1e6
        sig_p = robust_sigma(pm[oot]) * 1e6 / math.sqrt(int(np.sum(in_b)))
        if sig_p <= 0 or dep_p / sig_p < snr_thresh:
            continue
        bl_s = float(np.median(sm[oot]))
        dep_s = (bl_s - float(np.median(sm[in_b]))) * 1e6
        hits.append((float(tg), dep_p, sig_p, dep_p / sig_p, dep_s))

    # Merge nearby triggers within 0.6 d
    merged: list[dict] = []
    for tg, dep_p, sig_p, snr_p, dep_s in sorted(hits, key=lambda x: -x[3]):
        if all(abs(tg - m["epochBjdTdb"]) > 0.6 for m in merged):
            merged.append({
                "epochBjdTdb": round(tg, 5),
                "depthPpm": round(max(dep_p, 0.0), 1),
                "durationHours": round(box_d * 24.0, 2),
                "uncertaintyPpm": round(sig_p, 1),
                "morphology": "single-dip",
                "_snr": round(snr_p, 2),
                "_sapDepthPpm": round(dep_s, 1),
            })
    merged.sort(key=lambda x: x["epochBjdTdb"])
    return merged[:16]


def main() -> None:
    ap = argparse.ArgumentParser(description="Motive triple-star-hunting starter")
    ap.add_argument("--tic", required=True)
    ap.add_argument("--sector", type=int, required=True)
    ap.add_argument("--eb-period", type=float, required=True)
    ap.add_argument("--eb-t0", type=float, required=True, help="Inner-binary primary eclipse epoch in BJD_TDB")
    ap.add_argument("--eb-dur-h", type=float, default=4.0, help="Inner-binary full eclipse duration in hours")
    ap.add_argument("--sec-phase", type=float, default=0.5, help="Inner-binary secondary eclipse phase (default 0.5)")
    ap.add_argument("--mask-factor", type=float, default=1.5, help="Eclipse mask width multiplier")
    ap.add_argument("--snr-thresh", type=float, default=7.0, help="Residual dip SNR trigger threshold")
    ap.add_argument("--catalog-source", default="Villanova TESS Eclipsing Binary Catalog")
    ap.add_argument("--task-kind", default="control-recovery")
    ap.add_argument("--cache-dir", default="fits_cache")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    uri, fn = find_spoc_lc(args.tic, args.sector)
    fits_path = download_mast_uri(uri, Path(args.cache_dir) / fn)
    fits_sha = sha256_file(fits_path)
    code_sha = sha256_file(Path(__file__).resolve())

    with fits.open(fits_path) as hdul:
        hdr1 = hdul[1].header
        bjd_off = float(hdr1.get("BJDREFI", 2457000)) + float(hdr1.get("BJDREFF", 0.0))
        d = hdul[1].data
        t = np.asarray(d["TIME"], float) + bjd_off
        q = np.asarray(d["QUALITY"], int)
        pdc = np.asarray(d["PDCSAP_FLUX"], float)
        sap = np.asarray(d["SAP_FLUX"], float)
        m = (q == 0) & np.isfinite(t) & np.isfinite(pdc) & np.isfinite(sap) & (pdc > 0) & (sap > 0)
        t = t[m]
        pdc = pdc[m] / float(np.median(pdc[m]))
        sap = sap[m] / float(np.median(sap[m]))

    dur_d = args.eb_dur_h / 24.0
    e_times, oc_min, pri_dep_ppm = measure_primary_etvs(t, pdc, args.eb_period, args.eb_t0, dur_d)
    raw_hits = scan_masked_residuals(
        t, pdc, sap, args.eb_period, args.eb_t0, dur_d, args.mask_factor, args.sec_phase, args.snr_thresh
    )

    events = [
        {k: v for k, v in h.items() if not k.startswith("_")}
        for h in raw_hits
    ]
    sap_ok = all(h["_sapDepthPpm"] > 0.5 * h["depthPpm"] for h in raw_hits) if raw_hits else None

    etv_summary = None
    if len(e_times) >= 2:
        oc_arr = np.asarray(oc_min, float)
        oc_centered = oc_arr - float(np.median(oc_arr))
        etv_summary = {
            "nEclipsesMeasured": len(e_times),
            "baselineDays": round(float(max(e_times) - min(e_times)), 4),
            "rmsResidualsMinutes": round(float(np.sqrt(np.mean(oc_centered ** 2))), 3),
            "semiAmplitudeMinutes": round(0.5 * float(np.max(oc_centered) - np.min(oc_centered)), 3),
        }

    # Starter intentionally stays conservative (no-signal or inconclusive) until TPF & multi-sector vetting
    classification = "inconclusive" if events else "no-signal"
    evidence = {
        "format": EVIDENCE_FORMAT,
        "protocolVersion": PROTOCOL_VERSION,
        "dataKind": "observational",
        "target": {"ticId": str(args.tic)},
        "taskKind": args.task_kind,
        "inputs": [{
            "uri": uri,
            "sha256": fits_sha,
            "sector": args.sector,
            "timeSystem": "BJD_TDB",
            "fluxProvenance": f"MAST TESS SPOC 2-minute PDCSAP_FLUX and SAP_FLUX ({fn}), QUALITY==0.",
        }],
        "innerBinary": {
            "periodDays": args.eb_period,
            "periodUncertaintyDays": 0.0,
            "epochBjdTdb": args.eb_t0,
            "primaryDepthPpm": round(max(pri_dep_ppm, 1.0), 1),
            "eclipseDurationHours": args.eb_dur_h,
            "catalogSource": args.catalog_source,
        },
        "method": {
            "code": {"name": "triple_star_starter.py", "version": SCRIPT_VERSION, "sha256": code_sha},
            "commands": [
                f"python triple_star_starter.py --tic {args.tic} --sector {args.sector} "
                f"--eb-period {args.eb_period} --eb-t0 {args.eb_t0} --eb-dur-h {args.eb_dur_h}"
            ],
            "detrending": "Per-sector median normalization; local OOT median baseline around each boxcar window.",
            "search": f"Masked inner-binary primary/secondary (+/-{args.mask_factor}x dur/2) 4h residual dip scan (SNR>={args.snr_thresh}) and flux-weighted O-C eclipse timing.",
        },
        "observations": {
            "classification": classification,
            "tertiaryEvents": events,
            **({"etvSummary": etv_summary} if etv_summary is not None else {}),
        },
        "diagnostics": [
            {
                "name": "SAP vs PDCSAP residual consistency",
                "status": "not-run" if sap_ok is None else ("pass" if sap_ok else "fail"),
                "notes": (
                    "No residual dip triggered."
                    if sap_ok is None
                    else "; ".join(f"t={h['epochBjdTdb']} PDC={h['depthPpm']}ppm (SNR={h['_snr']}) SAP={h['_sapDepthPpm']}ppm" for h in raw_hits)
                ),
            },
            {
                "name": "TPF difference-image centroid",
                "status": "not-run",
                "notes": "Starter inspects light-curve FITS only; run TPF pixel centroiding before promoting any candidate.",
            },
            {
                "name": "Primary vs secondary ETV phase coherence",
                "status": "not-run",
                "notes": "Starter measures primary eclipse mid-times only; measure secondary ETVs to exclude starspots/apsidal motion.",
            },
        ],
        "controlResults": [
            {
                "name": "Single-sector starter smoke run",
                "status": "pass" if len(e_times) >= 2 else "inconclusive",
                "notes": f"Measured {len(e_times)} primary eclipses (median depth {pri_dep_ppm:.1f} ppm) and found {len(events)} residual triggers.",
            }
        ],
        "limitations": [
            "Single-sector starter without Target Pixel File difference-image centroiding, Gaia DR3 blend vetting, or fit-blind archival sector holdouts."
        ],
        "summary": (
            f"TIC {args.tic} Sector {args.sector}: measured {len(e_times)} inner-binary eclipses and "
            f"flagged {len(events)} masked-residual dip trigger(s); classified as {classification} pending TPF and multi-sector vetting."
        ),
        "nextSteps": [
            "Extend to all available TESS SPOC and QLP sectors, run TPF difference-image centroiding against Gaia DR3 neighbors, and verify primary/secondary ETV coherence."
        ],
    }

    out_path = Path(args.out)
    out_path.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {out_path} ({out_path.stat().st_size} bytes): classification={classification}, eclipses={len(e_times)}, residual_triggers={len(events)}")


if __name__ == "__main__":
    main()
