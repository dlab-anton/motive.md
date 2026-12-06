#!/usr/bin/env python3
"""TESS Systematics (SAP_BKG, Momentum Dumps, Orbit Gaps) & Per-Transit O-C TTV Audit.

Runs on completed `run_statval_*` directories using their local verified SPOC `_lc.fits`
files (read-only) and global Mandel-Agol posterior parameters from `run-log.json`.

Writes `systematicsTtv` into `run-log.json` and appends idempotent `tess-systematics`
and `ttv-oc-analysis` checks to `evidence.json`.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
from pathlib import Path
from typing import Any

import batman
import numpy as np
from astropy.io import fits
from scipy import optimize, stats

DEFAULT_ASTRO_WORK = Path(os.environ.get("EXOPLANET_ASTRO_WORK", "astro-work"))
TESS_ORBIT_DAYS = 13.70


def _cln(x: Any) -> Any:
    if isinstance(x, dict):
        return {k: _cln(v) for k, v in x.items()}
    if isinstance(x, list):
        return [_cln(v) for v in x]
    if isinstance(x, (bool, np.bool_)):
        return bool(x)
    if isinstance(x, (int, np.integer)):
        return int(x)
    if isinstance(x, (float, np.floating)):
        return None if (math.isnan(x) or math.isinf(x)) else float(x)
    return x


def _sector_from_path(p: Path) -> int:
    m = re.search(r"-s(\d{4})-", p.name)
    return int(m.group(1)) if m else -1


def locate_lc_fits(rl: dict[str, Any], search_roots: list[Path]) -> list[tuple[int, Path]]:
    """Find matching `_lc.fits` files for a statval run (strictly read-only)."""
    tic = str(rl.get("ticId") or "").strip()
    tic16 = tic.zfill(16)
    wanted_names = set()
    for inp in rl.get("inputs") or []:
        uri = str(inp.get("uri") or "")
        if uri.endswith("_lc.fits"):
            wanted_names.add(uri.split("/")[-1])

    by_sec: dict[int, Path] = {}
    fallback_by_sec: dict[int, Path] = {}
    for root in search_roots:
        if not root.exists():
            continue
        for p in root.rglob(f"*{tic16}*_lc.fits"):
            sec = _sector_from_path(p)
            if p.name in wanted_names:
                by_sec[sec] = p
            elif sec not in fallback_by_sec:
                fallback_by_sec[sec] = p
        if not by_sec and not fallback_by_sec:
            for p in root.rglob(f"*{tic}*_lc.fits"):
                sec = _sector_from_path(p)
                if p.name in wanted_names:
                    by_sec[sec] = p
                elif sec not in fallback_by_sec:
                    fallback_by_sec[sec] = p

    merged = dict(fallback_by_sec)
    merged.update(by_sec)
    target_secs = set(int(s) for s in (rl.get("sectors") or []))
    if target_secs:
        filtered = {s: p for s, p in merged.items() if s in target_secs}
        if filtered:
            merged = filtered
    return sorted(merged.items(), key=lambda kv: kv[0])


def find_known_sibling(tic: str, astro_work: Path) -> tuple[float, float]:
    """Recover --known-p and --known-t0 from matching ASTRO_WORK run_vet log if any."""
    if not astro_work.exists():
        return 0.0, 0.0
    for p in sorted(astro_work.glob("run_vet_*/run-log.json")):
        try:
            rl = json.loads(p.read_text(encoding="utf-8"))
            if str(rl.get("tic") or "").strip() != tic:
                continue
            cmd = str(rl.get("cmd") or "")
            mp = re.search(r"--known-p\s+([0-9eE.+\-]+)", cmd)
            mt = re.search(r"--known-t0\s+([0-9eE.+\-]+)", cmd)
            kp = float(mp.group(1)) if mp else 0.0
            kt0 = float(mt.group(1)) if mt else 0.0
            if kp > 0:
                return kp, kt0
        except Exception:
            continue
    return 0.0, 0.0


def _wls_linear_residual_chi2(dt: np.ndarray, y: np.ndarray, yerr: np.ndarray, model: np.ndarray) -> tuple[float, np.ndarray]:
    """Marginalize local linear baseline y ≈ (c0 + c1*dt) * model via exact weighted least squares."""
    w = 1.0 / np.maximum(yerr, 1e-6) ** 2
    X0 = model
    X1 = dt * model
    a00 = float(np.sum(w * X0 * X0))
    a01 = float(np.sum(w * X0 * X1))
    a11 = float(np.sum(w * X1 * X1))
    b0 = float(np.sum(w * X0 * y))
    b1 = float(np.sum(w * X1 * y))
    det = a00 * a11 - a01 * a01
    if det <= 1e-24:
        c0 = b0 / max(a00, 1e-24)
        c1 = 0.0
    else:
        c0 = (a11 * b0 - a01 * b1) / det
        c1 = (-a01 * b0 + a00 * b1) / det
    pred = (c0 + c1 * dt) * model
    chi2 = float(np.sum(w * (y - pred) ** 2))
    return chi2, pred


def _fit_single_transit_depth(
    dt: np.ndarray, y: np.ndarray, yerr: np.ndarray, template_dip: np.ndarray
) -> tuple[float, float, float]:
    """Linear WLS fit for y ≈ c0 + c1*dt - scale * template_dip (template_dip >= 0, unit peak)."""
    # Design matrix [1, dt, -template_dip]
    inv_sig = 1.0 / np.maximum(yerr, 1e-6)
    A = np.column_stack([np.ones_like(dt), dt, -template_dip]) * inv_sig[:, None]
    b = y * inv_sig
    try:
        ata = A.T @ A
        cov = np.linalg.inv(ata)
        theta = cov @ (A.T @ b)
        depth_frac = float(theta[2])
        depth_err = float(math.sqrt(max(cov[2, 2], 1e-18)))
        snr = depth_frac / depth_err if depth_err > 0 else 0.0
        return depth_frac * 1e6, depth_err * 1e6, snr
    except Exception:
        return 0.0, 0.0, 0.0


def audit_run(run_dir: Path, astro_work: Path = DEFAULT_ASTRO_WORK, extra_fits_dirs: list[Path] | None = None) -> dict[str, Any]:
    rl_path = run_dir / "run-log.json"
    ev_path = run_dir / "evidence.json"
    rl = json.loads(rl_path.read_text(encoding="utf-8"))

    tic = str(rl["ticId"])
    per = float(rl["periodDays"])
    ma = rl.get("mandelAgol") or {}
    t0 = float(ma.get("t0RefinedBjd") or rl["epochBjdTdb"])
    dur_d = float(ma.get("t14Hours") or rl.get("durationHours") or 2.0) / 24.0
    rp = float(ma.get("rpOverRs") or 0.02)
    b_imp = float(ma.get("impactParamB") or 0.3)
    a_rs = float(ma.get("aOverRs") or 10.0)
    u1 = float(ma.get("u1") or 0.3)
    u2 = float(ma.get("u2") or 0.2)
    inc_deg = float(math.degrees(math.acos(min(max(b_imp / max(a_rs, 1.01), 0.0), 0.9999))))

    search_roots = list(extra_fits_dirs or []) + [astro_work]
    lc_files = locate_lc_fits(rl, search_roots)
    known_p, known_t0 = find_known_sibling(tic, astro_work)

    # TESS orbit proximity check
    orbit_diffs = {
        "0.5x": abs(per - 0.5 * TESS_ORBIT_DAYS) / (0.5 * TESS_ORBIT_DAYS),
        "1.0x": abs(per - 1.0 * TESS_ORBIT_DAYS) / (1.0 * TESS_ORBIT_DAYS),
        "2.0x": abs(per - 2.0 * TESS_ORBIT_DAYS) / (2.0 * TESS_ORBIT_DAYS),
    }
    closest_harm = min(orbit_diffs, key=orbit_diffs.get)
    min_orbit_rel_diff = float(orbit_diffs[closest_harm])
    near_tess_orbit = bool(min_orbit_rel_diff <= 0.05)

    # Build batman template helper
    bp = batman.TransitParams()
    bp.t0 = 0.0
    bp.per = per
    bp.rp = max(rp, 0.002)
    bp.a = max(a_rs, 1.1)
    bp.inc = inc_deg
    bp.ecc = 0.0
    bp.w = 90.0
    bp.limb_dark = "quadratic"
    bp.u = [u1, u2]

    half_win = max(2.8 * dur_d, 0.22)
    in_half = max(0.55 * dur_d, 0.015)
    dt0_bound = min(max(0.55 * dur_d, 0.015), 0.08)

    transits_out: list[dict[str, Any]] = []
    stacked_bkg_in_res: list[np.ndarray] = []
    stacked_bkg_oot_res: list[np.ndarray] = []

    for sec, fp in lc_files:
        with fits.open(fp) as hdul:
            d = hdul[1].data
            hdr = hdul[1].header
            bjdref = float(hdr.get("BJDREFI", 2457000)) + float(hdr.get("BJDREFF", 0.0))
            t_all = np.asarray(d["TIME"], dtype=float) + bjdref
            q_all = np.asarray(d["QUALITY"], dtype=np.int64)
            f_all = np.asarray(d["PDCSAP_FLUX"], dtype=float)
            fe_all = np.asarray(d["PDCSAP_FLUX_ERR"], dtype=float)
            bkg_all = np.asarray(d["SAP_BKG"], dtype=float) if "SAP_BKG" in d.names else np.full_like(t_all, np.nan)

        valid_t = np.isfinite(t_all)
        t_all, q_all, f_all, fe_all, bkg_all = t_all[valid_t], q_all[valid_t], f_all[valid_t], fe_all[valid_t], bkg_all[valid_t]
        if len(t_all) < 20:
            continue

        # Identify data gaps (> 0.5 d) & momentum dumps (bit 5 = 32) & straylight (bit 12 = 4096) on full time array
        good_f = (q_all == 0) & np.isfinite(f_all) & np.isfinite(fe_all) & (fe_all > 0)
        t_good = t_all[good_f]
        if len(t_good) < 20:
            continue
        dt_step = np.diff(t_good)
        gap_idxs = np.where(dt_step > 0.5)[0]
        gap_edges = [float(t_good[0]), float(t_good[-1])]
        for gi in gap_idxs:
            gap_edges.append(float(t_good[gi]))
            gap_edges.append(float(t_good[gi + 1]))
        gap_edges_arr = np.array(gap_edges, dtype=float)

        dump_times = t_all[(q_all & 32) != 0]
        stray_times = t_all[(q_all & 4096) != 0]

        # Cadence exposure time (days)
        med_cad = float(np.median(dt_step[dt_step < 0.05])) if np.any(dt_step < 0.05) else 2.0 / 1440.0
        supersamp = 7 if med_cad > 0.004 else 1

        # Normalize sector PDCSAP flux
        med_flux = float(np.nanmedian(f_all[good_f]))
        if not np.isfinite(med_flux) or med_flux <= 0:
            continue
        y_all = f_all / med_flux
        ye_all = fe_all / med_flux

        n_min = int(math.floor((float(t_good[0]) - t0) / per)) - 1
        n_max = int(math.ceil((float(t_good[-1]) - t0) / per)) + 1

        for n in range(n_min, n_max + 1):
            t_pred = t0 + n * per
            if t_pred < float(t_good[0]) - 0.1 or t_pred > float(t_good[-1]) + 0.1:
                continue

            # Extract good cadences in window
            m_win = good_f & (np.abs(t_all - t_pred) <= half_win)
            # Mask sibling known planet if present
            if known_p > 0:
                ph_k = np.abs(((t_all - known_t0 + 0.5 * known_p) % known_p) - 0.5 * known_p)
                m_win = m_win & (ph_k > 0.12)

            tw = t_all[m_win]
            if len(tw) < 8:
                continue
            dt_w = tw - t_pred
            yw = y_all[m_win]
            yew = ye_all[m_win]
            bkg_w = bkg_all[m_win]

            m_in = np.abs(dt_w) <= in_half
            m_oot = np.abs(dt_w) > max(0.75 * dur_d, 0.02)
            n_in = int(np.sum(m_in))
            n_oot = int(np.sum(m_oot))
            if n_in < 3 or n_oot < 6:
                continue

            # Rescale errors to local OOT scatter so chi2 is calibrated
            oot_mad = 1.4826 * float(np.median(np.abs(yw[m_oot] - np.median(yw[m_oot]))))
            eff_err = np.maximum(yew, max(oot_mad, 5e-5))

            # Systematics for this transit
            near_dump = bool(len(dump_times) > 0 and float(np.min(np.abs(dump_times - t_pred))) <= 0.15)
            near_stray = bool(len(stray_times) > 0 and float(np.min(np.abs(stray_times - t_pred))) <= in_half)
            dist_gap = float(np.min(np.abs(gap_edges_arr - t_pred)))
            near_gap = bool(dist_gap < 0.35)

            bkg_ratio = None
            bkg_z = None
            bkg_spike = False
            bkg_in_v = bkg_w[m_in & np.isfinite(bkg_w)]
            bkg_oot_v = bkg_w[m_oot & np.isfinite(bkg_w)]
            if len(bkg_in_v) >= 2 and len(bkg_oot_v) >= 4:
                med_in = float(np.median(bkg_in_v))
                med_oot = float(np.median(bkg_oot_v))
                mad_oot = 1.4826 * float(np.median(np.abs(bkg_oot_v - med_oot)))
                bkg_ratio = med_in / max(abs(med_oot), 1.0)
                if mad_oot > 0:
                    bkg_z = (med_in - med_oot) / (mad_oot / math.sqrt(len(bkg_in_v)))
                else:
                    bkg_z = 0.0
                bkg_spike = bool((bkg_z >= 3.0) and (bkg_ratio >= 1.05))
                if mad_oot > 0:
                    stacked_bkg_in_res.append((bkg_in_v - med_oot) / mad_oot)
                    stacked_bkg_oot_res.append((bkg_oot_v - med_oot) / mad_oot)

            clean_tr = bool((not near_dump) and (not near_gap) and (not bkg_spike))

            # Per-transit depth fit at t_pred
            bp.t0 = 0.0
            bm = batman.TransitModel(bp, dt_w, supersample_factor=supersamp, exp_time=med_cad)
            f0 = bm.light_curve(bp)
            dip0 = 1.0 - f0
            max_dip = float(np.max(dip0))
            if max_dip <= 1e-7:
                continue
            unit_dip = dip0 / max_dip
            dep_ppm, dep_err_ppm, snr_n = _fit_single_transit_depth(dt_w, yw, eff_err, unit_dip)

            # Per-transit mid-time fit (profile chi2 over dt0)
            def _obj(dt0_val: float) -> float:
                bp.t0 = float(dt0_val)
                fm = bm.light_curve(bp)
                c2, _ = _wls_linear_residual_chi2(dt_w, yw, eff_err, fm)
                return c2

            # Coarse grid first to prevent local minima, then refine with bounded Brent
            grid = np.linspace(-dt0_bound, dt0_bound, 41)
            c2_grid = np.array([_obj(g) for g in grid])
            best_i = int(np.argmin(c2_grid))
            lo_b = float(grid[max(0, best_i - 2)])
            hi_b = float(grid[min(len(grid) - 1, best_i + 2)])
            res_opt = optimize.minimize_scalar(_obj, bounds=(lo_b, hi_b), method="bounded")
            dt0_best = float(res_opt.x)
            c2_min = float(res_opt.fun)

            # Compute exact profile 1-sigma (Delta chi2 = 1) uncertainty
            sigma_hi = None
            sigma_lo = None
            target_c2 = c2_min + 1.0

            def profile_delta(dt0_val: float) -> float:
                return _obj(dt0_val) - target_c2

            # Scan right
            r_grid = np.linspace(dt0_best, dt0_bound, 25)
            r_c2 = np.array([_obj(g) for g in r_grid])
            idx_r = np.where(r_c2 >= target_c2)[0]
            if len(idx_r) > 0 and idx_r[0] > 0:
                k = int(idx_r[0])
                sigma_hi = float(optimize.brentq(profile_delta, r_grid[k - 1], r_grid[k]) - dt0_best)
            # Scan left
            l_grid = np.linspace(dt0_best, -dt0_bound, 25)
            l_c2 = np.array([_obj(g) for g in l_grid])
            idx_l = np.where(l_c2 >= target_c2)[0]
            if len(idx_l) > 0 and idx_l[0] > 0:
                k = int(idx_l[0])
                sigma_lo = float(dt0_best - optimize.brentq(profile_delta, l_grid[k], l_grid[k - 1]))

            if sigma_hi is not None and sigma_lo is not None:
                dt0_err = 0.5 * (sigma_hi + sigma_lo)
            elif sigma_hi is not None:
                dt0_err = sigma_hi
            elif sigma_lo is not None:
                dt0_err = sigma_lo
            else:
                dt0_err = dt0_bound  # unconstrained

            # Keep in TTV series only if well-constrained (not hitting boundary, SNR >= 2.0, err < 0.4*dur)
            hit_bound = (abs(dt0_best) >= 0.92 * dt0_bound)
            used_ttv = bool(
                (snr_n >= 2.0)
                and (not hit_bound)
                and (dt0_err > 1e-5)
                and (dt0_err < 0.40 * dur_d)
                and (sigma_hi is not None and sigma_lo is not None)
            )

            transits_out.append({
                "epoch": int(n),
                "sector": int(sec),
                "tPredBjd": round(t_pred, 6),
                "tMidBjd": round(t_pred + dt0_best, 6),
                "dt0Min": round(dt0_best * 1440.0, 3),
                "tMidErrMin": round(dt0_err * 1440.0, 3),
                "depthPpm": round(dep_ppm, 1),
                "depthErrPpm": round(dep_err_ppm, 1),
                "snr": round(snr_n, 2),
                "nIn": n_in,
                "nOot": n_oot,
                "bkgRatio": round(bkg_ratio, 4) if bkg_ratio is not None else None,
                "bkgZ": round(bkg_z, 2) if bkg_z is not None else None,
                "bkgSpike": bkg_spike,
                "nearMomentumDump": near_dump,
                "nearStraylight": near_stray,
                "nearOrbitGap": near_gap,
                "distToGapDays": round(dist_gap, 3),
                "clean": clean_tr,
                "usedInTtv": used_ttv,
            })

    # Deduplicate same epoch across overlapping sectors (keep higher SNR)
    by_ep: dict[int, dict[str, Any]] = {}
    for tr in transits_out:
        ep = tr["epoch"]
        if ep not in by_ep or tr["snr"] > by_ep[ep]["snr"]:
            by_ep[ep] = tr
    transits_out = sorted(by_ep.values(), key=lambda x: x["epoch"])

    # Aggregate Systematics
    n_tot = len(transits_out)
    n_clean = sum(1 for x in transits_out if x["clean"])
    n_dump = sum(1 for x in transits_out if x["nearMomentumDump"])
    n_gap = sum(1 for x in transits_out if x["nearOrbitGap"])
    n_stray = sum(1 for x in transits_out if x["nearStraylight"])
    n_bkg_spike = sum(1 for x in transits_out if x["bkgSpike"])
    bkg_ratios = [x["bkgRatio"] for x in transits_out if x["bkgRatio"] is not None]
    med_bkg_ratio = float(np.median(bkg_ratios)) if bkg_ratios else None
    max_bkg_ratio = float(np.max(bkg_ratios)) if bkg_ratios else None

    if stacked_bkg_in_res and stacked_bkg_oot_res:
        in_all = np.concatenate(stacked_bkg_in_res)
        oot_all = np.concatenate(stacked_bkg_oot_res)
        oot_sd = max(1.4826 * float(np.median(np.abs(oot_all - np.median(oot_all)))), 1e-3)
        stacked_bkg_z = float((np.median(in_all) - np.median(oot_all)) / (oot_sd / math.sqrt(max(len(in_all), 1))))
    else:
        stacked_bkg_z = None

    frac_clean = (n_clean / n_tot) if n_tot > 0 else 0.0
    frac_dump = (n_dump / n_tot) if n_tot > 0 else 0.0
    frac_gap = (n_gap / n_tot) if n_tot > 0 else 0.0

    if n_tot == 0:
        sys_gate = "warn"
        sys_reason = "No full transit windows located in local FITS files."
    elif (stacked_bkg_z is not None and stacked_bkg_z >= 5.0 and (med_bkg_ratio or 1.0) >= 1.05) or frac_clean < 0.35 or frac_dump >= 0.5:
        sys_gate = "fail"
        sys_reason = (
            f"Systematic contamination risk: clean={n_clean}/{n_tot} ({frac_clean*100:.0f}%), "
            f"momentumDump={n_dump}/{n_tot}, orbitGap={n_gap}/{n_tot}, bkgZ={stacked_bkg_z}."
        )
    elif (stacked_bkg_z is not None and stacked_bkg_z >= 3.0) or frac_clean < 0.65 or (near_tess_orbit and frac_gap >= 0.35):
        sys_gate = "warn"
        sys_reason = (
            f"Partial systematic proximity: clean={n_clean}/{n_tot} ({frac_clean*100:.0f}%), "
            f"orbitGap={n_gap}/{n_tot}, momentumDump={n_dump}/{n_tot}, nearTessOrbit={near_tess_orbit}."
        )
    else:
        sys_gate = "pass"
        sys_reason = (
            f"Clean TESS systematics: {n_clean}/{n_tot} ({frac_clean*100:.0f}%) transits free of momentum dumps, "
            f"orbit gaps (<0.35d), and SAP_BKG spikes (stacked bkgZ={stacked_bkg_z if stacked_bkg_z is not None else 'n/a'})."
        )

    # Aggregate O-C TTVs
    ttv_pts = [x for x in transits_out if x["usedInTtv"]]
    n_ttv = len(ttv_pts)
    ttv_summary: dict[str, Any] = {
        "nTotalTransits": n_tot,
        "nMeasuredTtv": n_ttv,
        "baselineDays": round(float(transits_out[-1]["tPredBjd"] - transits_out[0]["tPredBjd"]), 2) if n_tot >= 2 else 0.0,
        "linearT0Bjd": None,
        "linearPeriodDays": None,
        "linearPeriodErrDays": None,
        "chi2Linear": None,
        "dofLinear": None,
        "chi2RedLinear": None,
        "pValueLinear": None,
        "ttvRmsMin": None,
        "maxAbsOcMin": None,
        "maxAbsOcSigma": None,
        "deltaBicQuad": None,
        "ttvFlag": "INSUFFICIENT_TRANSITS",
        "depthChi2Red": None,
    }

    # Depth consistency across all transits
    if n_tot >= 3:
        deps = np.array([x["depthPpm"] for x in transits_out], float)
        derrs = np.maximum(np.array([x["depthErrPpm"] for x in transits_out], float), 1.0)
        dw = 1.0 / derrs ** 2
        d_mean = float(np.sum(dw * deps) / np.sum(dw))
        ttv_summary["depthWeightedMeanPpm"] = round(d_mean, 1)
        ttv_summary["depthChi2Red"] = round(float(np.sum(dw * (deps - d_mean) ** 2) / max(n_tot - 1, 1)), 2)

    if n_ttv >= 3:
        ep_arr = np.array([x["epoch"] for x in ttv_pts], dtype=float)
        tm_arr = np.array([x["tMidBjd"] for x in ttv_pts], dtype=float)
        te_arr = np.array([x["tMidErrMin"] / 1440.0 for x in ttv_pts], dtype=float)
        w = 1.0 / np.maximum(te_arr, 1e-6) ** 2

        # Center epoch for numerical stability
        ep_c = ep_arr - np.mean(ep_arr)
        A1 = np.column_stack([np.ones_like(ep_c), ep_c]) * np.sqrt(w)[:, None]
        b1 = tm_arr * np.sqrt(w)
        cov1 = np.linalg.inv(A1.T @ A1)
        th1 = cov1 @ (A1.T @ b1)
        pred1 = th1[0] + th1[1] * ep_c
        res_days = tm_arr - pred1
        res_min = res_days * 1440.0
        oc_sig = res_days / te_arr
        chi2_lin = float(np.sum(oc_sig ** 2))
        dof_lin = max(n_ttv - 2, 1)
        chi2_red = chi2_lin / dof_lin
        pval_lin = float(stats.chi2.sf(chi2_lin, dof_lin))

        # Quadratic fit (for secular / long-period TTV curvature)
        delta_bic_quad = None
        if n_ttv >= 4:
            A2 = np.column_stack([np.ones_like(ep_c), ep_c, ep_c ** 2]) * np.sqrt(w)[:, None]
            try:
                cov2 = np.linalg.inv(A2.T @ A2)
                th2 = cov2 @ (A2.T @ b1)
                pred2 = th2[0] + th2[1] * ep_c + th2[2] * (ep_c ** 2)
                chi2_quad = float(np.sum(((tm_arr - pred2) / te_arr) ** 2))
                bic_lin = chi2_lin + 2.0 * math.log(n_ttv)
                bic_quad = chi2_quad + 3.0 * math.log(n_ttv)
                delta_bic_quad = round(bic_lin - bic_quad, 2)
            except Exception:
                pass

        # Attach O-C back to transit list
        oc_map = {int(ep): (float(rm), float(osg)) for ep, rm, osg in zip(ep_arr, res_min, oc_sig)}
        for tr in transits_out:
            if tr["epoch"] in oc_map:
                rm, osg = oc_map[tr["epoch"]]
                tr["ocMin"] = round(rm, 3)
                tr["ocSigma"] = round(osg, 2)
            else:
                tr["ocMin"] = None
                tr["ocSigma"] = None

        t0_fit = float(th1[0] - th1[1] * np.mean(ep_arr))
        p_fit = float(th1[1])
        p_err = float(math.sqrt(max(cov1[1, 1], 0.0)))
        ttv_rms = float(math.sqrt(np.mean(res_min ** 2)))
        max_oc = float(np.max(np.abs(res_min)))
        max_sig = float(np.max(np.abs(oc_sig)))

        if n_ttv >= 5 and (pval_lin < 0.003 or (chi2_red >= 2.5 and max_sig >= 3.0)):
            ttv_flag = "TTV_CANDIDATE"
        elif n_ttv >= 4 and (pval_lin < 0.05 or chi2_red >= 1.8):
            ttv_flag = "MARGINAL_TTV"
        else:
            ttv_flag = "LINEAR_CONSISTENT"

        ttv_summary.update({
            "linearT0Bjd": round(t0_fit, 6),
            "linearPeriodDays": round(p_fit, 8),
            "linearPeriodErrDays": round(p_err, 8),
            "chi2Linear": round(chi2_lin, 2),
            "dofLinear": int(dof_lin),
            "chi2RedLinear": round(chi2_red, 2),
            "pValueLinear": round(pval_lin, 5),
            "ttvRmsMin": round(ttv_rms, 2),
            "maxAbsOcMin": round(max_oc, 2),
            "maxAbsOcSigma": round(max_sig, 2),
            "deltaBicQuad": delta_bic_quad,
            "ttvFlag": ttv_flag,
        })
    else:
        for tr in transits_out:
            tr["ocMin"] = None
            tr["ocSigma"] = None

    block = _cln({
        "nLcFilesUsed": len(lc_files),
        "sectorsAudited": [s for s, _ in lc_files],
        "systematics": {
            "gate": sys_gate,
            "reason": sys_reason,
            "nearTessOrbit": near_tess_orbit,
            "closestOrbitHarmonic": closest_harm,
            "minOrbitRelDiffPct": round(min_orbit_rel_diff * 100.0, 2),
            "nTotalTransits": n_tot,
            "nCleanTransits": n_clean,
            "fracCleanTransits": round(frac_clean, 3),
            "nNearMomentumDump": n_dump,
            "nNearOrbitGap": n_gap,
            "nNearStraylight": n_stray,
            "nBkgSpikes": n_bkg_spike,
            "medianBkgRatio": round(med_bkg_ratio, 4) if med_bkg_ratio is not None else None,
            "maxBkgRatio": round(max_bkg_ratio, 4) if max_bkg_ratio is not None else None,
            "stackedBkgZ": round(stacked_bkg_z, 2) if stacked_bkg_z is not None else None,
        },
        "ttv": ttv_summary,
        "transits": transits_out,
    })

    rl["systematicsTtv"] = block
    rl_path.write_text(json.dumps(rl, indent=2), encoding="utf-8")

    if ev_path.exists():
        ev = json.loads(ev_path.read_text(encoding="utf-8"))
        checks = [c for c in (ev.get("checks") or []) if c.get("id") not in ("tess-systematics", "ttv-oc-analysis")]
        checks.append({
            "id": "tess-systematics",
            "title": "TESS SAP_BKG, Momentum-Dump & Orbit-Gap Systematics Audit",
            "status": sys_gate,
            "metric": f"clean={n_clean}/{n_tot} ({frac_clean*100:.0f}%), dumps={n_dump}, gaps={n_gap}, bkgZ={block['systematics']['stackedBkgZ']}, nearOrbit={near_tess_orbit}",
            "detail": sys_reason,
        })
        checks.append({
            "id": "ttv-oc-analysis",
            "title": "Per-Transit O-C Transit Timing Variation (TTV) Audit",
            "status": "pass" if ttv_summary["ttvFlag"] in ("LINEAR_CONSISTENT", "TTV_CANDIDATE", "MARGINAL_TTV") else "warn",
            "metric": (
                f"{ttv_summary['ttvFlag']} (N={n_ttv}/{n_tot}, RMS={ttv_summary['ttvRmsMin']} min, "
                f"chi2_red={ttv_summary['chi2RedLinear']}, max|O-C|={ttv_summary['maxAbsOcMin']} min / {ttv_summary['maxAbsOcSigma']}sigma)"
            ),
            "detail": f"Baseline {ttv_summary['baselineDays']} d; linear P={ttv_summary['linearPeriodDays']} +/- {ttv_summary['linearPeriodErrDays']} d; depth chi2_red={ttv_summary['depthChi2Red']}.",
        })
        ev["checks"] = checks
        ev_path.write_text(json.dumps(ev, indent=2), encoding="utf-8")

    return block


def main() -> int:
    ap = argparse.ArgumentParser(description="Run TESS SAP_BKG systematics and per-transit O-C TTV audit.")
    ap.add_argument("--run-dir", default="", help="Single run_statval_* directory.")
    ap.add_argument("--enrich-runs-dir", default="", help="Directory containing multiple run_statval_* subdirectories.")
    ap.add_argument("--astro-work", default=str(DEFAULT_ASTRO_WORK))
    ap.add_argument("--fits-dir", action="append", type=Path, default=[], help="Additional directory to search for FITS (repeatable).")
    args = ap.parse_args()

    astro_work = Path(args.astro_work)
    dirs: list[Path] = []
    if args.run_dir:
        dirs.append(Path(args.run_dir))
    if args.enrich_runs_dir:
        dirs.extend(sorted(Path(args.enrich_runs_dir).glob("run_statval_*")))
    if not dirs:
        ap.error("Provide --run-dir or --enrich-runs-dir")

    for rd in dirs:
        if not (rd / "run-log.json").exists():
            continue
        blk = audit_run(rd, astro_work=astro_work, extra_fits_dirs=args.fits_dir)
        sy = blk["systematics"]
        tv = blk["ttv"]
        print(
            f"[SYS/TTV] {rd.name:28s} | sys={sy['gate'].upper():4s} (clean={sy['nCleanTransits']}/{sy['nTotalTransits']}, "
            f"dump={sy['nNearMomentumDump']}, gap={sy['nNearOrbitGap']}, bkgZ={sy['stackedBkgZ']}, orb={sy['nearTessOrbit']}) | "
            f"TTV={tv['ttvFlag']:17s} (N={tv['nMeasuredTtv']}, RMS={tv['ttvRmsMin']}m, chi2r={tv['chi2RedLinear']}, maxSig={tv['maxAbsOcSigma']})",
            flush=True,
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
