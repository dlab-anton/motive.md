#!/usr/bin/env python3
"""Publication-Grade 1-Page (4-Panel) Vetting Summary Figure Generator.

Generates `vetting_summary.png` (300 DPI) and `vetting_summary.pdf` inside each
`run_statval_*` directory (and optionally copies `tic_<TIC>_vetting.png` to
`web/data/figures/` for the Exoplanet.md console UI).

Panels:
  A. Phase-folded local-linear PDCSAP transit (odd/even binned) + Mandel-Agol fit & residuals
  B. Per-transit O-C TTV timeline (minutes) & depth/systematics stability
  C. TESS TPF in-transit minus OOT difference image (or aperture stamp) + SPOC aperture + Gaia DR4 stars
  D. TRICERATOPS Bayesian scenario probabilities + quantitative readiness summary card
"""
from __future__ import annotations

import argparse
import json
import math
import re
import shutil
from pathlib import Path
from typing import Any

import matplotlib
matplotlib.use("Agg")
import matplotlib.gridspec as gridspec
import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle
import numpy as np
from astropy.io import fits
from astropy.wcs import WCS

from sys_ttv_audit import DEFAULT_ASTRO_WORK, find_known_sibling, locate_lc_fits


def _locate_tp_fits(rl: dict[str, Any], search_roots: list[Path]) -> Path | None:
    tic = str(rl.get("ticId") or "").strip()
    tic16 = tic.zfill(16)
    wanted = {
        str(inp.get("uri") or "").split("/")[-1]
        for inp in (rl.get("inputs") or [])
        if str(inp.get("uri") or "").endswith("_tp.fits")
    }
    matches: list[Path] = []
    for root in search_roots:
        for p in root.rglob(f"*{tic16}*_tp.fits"):
            if not wanted or p.name in wanted:
                matches.append(p)
        if not matches:
            for p in root.rglob(f"*{tic}*_tp.fits"):
                matches.append(p)
    if not matches:
        return None
    # Prefer standard 2-min SPOC (`-s_tp.fits`) and latest sector
    matches.sort(key=lambda p: (0 if "-s_tp.fits" in p.name else 1, p.name))
    return matches[-1]


def _load_folded_data(rl: dict[str, Any], astro_work: Path, search_roots: list[Path]):
    tic = str(rl["ticId"])
    per = float(rl["periodDays"])
    ma = rl.get("mandelAgol") or {}
    t0 = float(ma.get("t0RefinedBjd") or rl["epochBjdTdb"])
    dur_d = float(ma.get("t14Hours") or rl.get("durationHours") or 2.0) / 24.0
    half_win = max(2.6 * dur_d, 0.16)
    known_p, known_t0 = find_known_sibling(tic, astro_work)

    lc_files = locate_lc_fits(rl, search_roots)
    dt_list, y_list, ye_list, ep_list = [], [], [], []
    for _, fp in lc_files:
        with fits.open(fp) as hdul:
            d = hdul[1].data
            hdr = hdul[1].header
            bjdref = float(hdr.get("BJDREFI", 2457000)) + float(hdr.get("BJDREFF", 0.0))
            t = np.asarray(d["TIME"], float) + bjdref
            q = np.asarray(d["QUALITY"], np.int64)
            f = np.asarray(d["PDCSAP_FLUX"], float)
            fe = np.asarray(d["PDCSAP_FLUX_ERR"], float)
        m = (q == 0) & np.isfinite(t) & np.isfinite(f) & np.isfinite(fe) & (fe > 0)
        if int(np.sum(m)) < 20:
            continue
        t, f, fe = t[m], f[m], fe[m]
        med = float(np.median(f))
        if med <= 0:
            continue
        f, fe = f / med, fe / med
        if known_p > 0:
            ph_k = np.abs(((t - known_t0 + 0.5 * known_p) % known_p) - 0.5 * known_p)
            mk = ph_k > 0.12
            t, f, fe = t[mk], f[mk], fe[mk]
        if len(t) < 10:
            continue

        n_min = int(math.floor((float(t[0]) - t0) / per)) - 1
        n_max = int(math.ceil((float(t[-1]) - t0) / per)) + 1
        for n in range(n_min, n_max + 1):
            tc = t0 + n * per
            mw = np.abs(t - tc) <= half_win
            if int(np.sum(mw)) < 6:
                continue
            dt_w = t[mw] - tc
            fw = f[mw]
            few = fe[mw]
            oot = np.abs(dt_w) > max(0.65 * dur_d, 0.02)
            if int(np.sum(oot)) < 4:
                continue
            coef = np.polyfit(dt_w[oot], fw[oot], 1)
            base = np.polyval(coef, dt_w)
            if np.any(base <= 0):
                continue
            dt_list.append(dt_w)
            y_list.append(fw / base)
            ye_list.append(few / base)
            ep_list.append(np.full(len(dt_w), n, dtype=int))

    if not dt_list:
        return None
    return (
        np.concatenate(dt_list),
        np.concatenate(y_list),
        np.concatenate(ye_list),
        np.concatenate(ep_list),
    )


def _bin_series(x: np.ndarray, y: np.ndarray, ye: np.ndarray, edges: np.ndarray):
    bx, by, bye = [], [], []
    for a, b in zip(edges[:-1], edges[1:]):
        m = (x >= a) & (x < b)
        if int(np.sum(m)) >= 2:
            w = 1.0 / np.maximum(ye[m], 1e-5) ** 2
            bx.append(float(np.mean(x[m])))
            by.append(float(np.sum(w * y[m]) / np.sum(w)))
            # Robust bin error combining formal & empirical scatter
            emp = float(np.std(y[m]) / math.sqrt(len(y[m])))
            frm = float(1.0 / math.sqrt(np.sum(w)))
            bye.append(max(emp, frm))
    return np.array(bx), np.array(by), np.array(bye)


def _compute_tpf_diff(tp_path: Path, per: float, t0: float, dur_d: float):
    with fits.open(tp_path) as hdul:
        d = hdul[1].data
        hdr1 = hdul[1].header
        bjdref = float(hdr1.get("BJDREFI", 2457000)) + float(hdr1.get("BJDREFF", 0.0))
        t = np.asarray(d["TIME"], float) + bjdref
        q = np.asarray(d["QUALITY"], np.int64)
        cube = np.asarray(d["FLUX"], float)
        ap_mask = np.asarray(hdul[2].data, np.int64)
        wcs = WCS(hdul[2].header)
        sec = int(hdul[0].header.get("SECTOR", -1))

    ph = np.abs(((t - t0 + 0.5 * per) % per) - 0.5 * per)
    good = (q == 0) & np.isfinite(t)
    m_in = good & (ph <= 0.45 * dur_d)
    m_oot = good & (ph > 0.75 * dur_d) & (ph <= max(3.0 * dur_d, 0.35))
    if int(np.sum(m_in)) >= 2 and int(np.sum(m_oot)) >= 6:
        img_in = np.nanmedian(cube[m_in], axis=0)
        img_oot = np.nanmedian(cube[m_oot], axis=0)
        diff = img_oot - img_in  # Positive peak = flux lost during transit!
        mode = f"OOT − In-Transit Diff (S{sec}, n_in={int(np.sum(m_in))})"
        return diff, ap_mask, wcs, mode, True
    img_med = np.nanmedian(cube[good], axis=0) if np.any(good) else np.nanmedian(cube, axis=0)
    return img_med, ap_mask, wcs, f"Median TPF Flux (S{sec})", False


def _draw_aperture_outline(ax, ap_mask: np.ndarray, color: str = "#facc15", lw: float = 1.6):
    opt = (ap_mask & 2) != 0
    ny, nx = opt.shape
    for r in range(ny):
        for c in range(nx):
            if not opt[r, c]:
                continue
            # Draw edges bordering non-aperture pixels
            if r == 0 or not opt[r - 1, c]:
                ax.plot([c - 0.5, c + 0.5], [r - 0.5, r - 0.5], color=color, lw=lw)
            if r == ny - 1 or not opt[r + 1, c]:
                ax.plot([c - 0.5, c + 0.5], [r + 0.5, r + 0.5], color=color, lw=lw)
            if c == 0 or not opt[r, c - 1]:
                ax.plot([c - 0.5, c - 0.5], [r - 0.5, r + 0.5], color=color, lw=lw)
            if c == nx - 1 or not opt[r, c + 1]:
                ax.plot([c + 0.5, c + 0.5], [r - 0.5, r + 0.5], color=color, lw=lw)


def render_vetting_figure(
    run_dir: Path,
    astro_work: Path = DEFAULT_ASTRO_WORK,
    web_figures_dir: Path | None = None,
    extra_fits_dirs: list[Path] | None = None,
) -> tuple[Path, Path]:
    search_roots = list(extra_fits_dirs or []) + [astro_work]
    rl_path = run_dir / "run-log.json"
    rl = json.loads(rl_path.read_text(encoding="utf-8"))

    tic = str(rl["ticId"])
    label = str(rl.get("label") or f"TIC {tic}")
    per = float(rl["periodDays"])
    ma = rl.get("mandelAgol") or {}
    tri = rl.get("triceratops") or {}
    dr4 = rl.get("gaiaDr4") or {}
    fr = rl.get("followupReadiness") or {}
    st_ttv = rl.get("systematicsTtv") or {}
    star = rl.get("star") or {}

    t0 = float(ma.get("t0RefinedBjd") or rl["epochBjdTdb"])
    t14_h = float(ma.get("t14Hours") or rl.get("durationHours") or 2.0)
    dur_d = t14_h / 24.0
    rp_re = ma.get("rpRearth")
    rp_err = ma.get("rpRearthErr")
    b_imp = ma.get("impactParamB")
    z_rho = ma.get("zRho")
    u_prob = ma.get("uShapeProb")
    verdict = str(rl.get("verdict") or "—")
    tier = str(fr.get("tier") or "—")
    secs = rl.get("sectors") or []

    plt.rcParams.update({
        "font.family": "DejaVu Sans",
        "font.size": 8.5,
        "axes.titlesize": 10.0,
        "axes.titleweight": "bold",
        "axes.labelsize": 8.5,
        "axes.edgecolor": "#cbd5e1",
        "axes.linewidth": 0.9,
        "xtick.color": "#334155",
        "ytick.color": "#334155",
        "text.color": "#0f172a",
    })

    fig = plt.figure(figsize=(14.0, 9.6), facecolor="#ffffff")
    outer = gridspec.GridSpec(
        2, 2, figure=fig,
        left=0.06, right=0.975, top=0.885, bottom=0.055,
        wspace=0.22, hspace=0.26,
    )

    # Top Title Banner
    tier_color = "#047857" if "TIER_1" in tier else ("#b45309" if "TIER_2" in tier else "#b91c1c")
    fig.text(
        0.06, 0.962,
        f"EXOPLANET.MD VETTING DOSSIER  |  {label}  (TIC {tic})",
        fontsize=13.5, fontweight="bold", color="#0f172a", va="top",
    )
    fig.text(
        0.975, 0.962,
        f"{verdict}  •  {tier}",
        fontsize=10.5, fontweight="bold", color=tier_color, ha="right", va="top",
        bbox=dict(boxstyle="round,pad=0.35", facecolor="#f8fafc", edgecolor=tier_color, lw=1.2),
    )
    sub_line = (
        f"P = {per:.6f} d   |   T₀ = {t0:.5f} BJD_TDB   |   "
        f"R_p = {rp_re} ± {rp_err} R⊕   |   T₁₄ = {t14_h:.2f} h   |   "
        f"b = {b_imp}   |   T_mag = {star.get('tmag', '—')}   |   "
        f"Sectors ({len(secs)}): {secs[:12]}"
    )
    fig.text(0.06, 0.928, sub_line, fontsize=8.8, color="#475569", va="top")

    # =========================================================================
    # PANEL A: Phase-Folded PDCSAP + Mandel-Agol Fit + Residuals
    # =========================================================================
    gs_a = gridspec.GridSpecFromSubplotSpec(2, 1, subplot_spec=outer[0, 0], height_ratios=[3.2, 1.0], hspace=0.06)
    ax_a = fig.add_subplot(gs_a[0])
    ax_ar = fig.add_subplot(gs_a[1], sharex=ax_a)

    folded = _load_folded_data(rl, astro_work, search_roots)
    curve = ma.get("curve") or {}
    c_dt_h = np.array(curve.get("dtHours") or [], float)
    c_fl = np.array(curve.get("modelFlux") or [], float)

    if folded is not None:
        dt_d, y_f, ye_f, ep_f = folded
        dt_h = dt_d * 24.0
        xlim_h = max(2.2 * t14_h, 3.0)
        m_lim = np.abs(dt_h) <= xlim_h
        dt_h, y_f, ye_f, ep_f = dt_h[m_lim], y_f[m_lim], ye_f[m_lim], ep_f[m_lim]

        # Raw cadences
        ax_a.scatter(dt_h, (y_f - 1.0) * 1e6, s=3.5, color="#94a3b8", alpha=0.22, rasterized=True, label="PDCSAP cadences")

        # Odd vs Even binned
        n_bins = 28
        edges = np.linspace(-xlim_h, xlim_h, n_bins + 1)
        odd = (ep_f % 2) != 0
        even = ~odd
        ox, oy, oye = _bin_series(dt_h[odd], y_f[odd], ye_f[odd], edges)
        ex, ey, eye = _bin_series(dt_h[even], y_f[even], ye_f[even], edges)
        if len(ox):
            ax_a.errorbar(ox, (oy - 1.0) * 1e6, yerr=oye * 1e6, fmt="o", ms=4.2, color="#0284c7", elinewidth=1.0, capsize=1.5, label="Odd transits (binned)")
        if len(ex):
            ax_a.errorbar(ex, (ey - 1.0) * 1e6, yerr=eye * 1e6, fmt="s", ms=4.0, color="#ea580c", elinewidth=1.0, capsize=1.5, alpha=0.88, label="Even transits (binned)")

        # Combined binned residuals vs Mandel-Agol model
        ax_all_x, ax_all_y, ax_all_ye = _bin_series(dt_h, y_f, ye_f, edges)
        if len(c_dt_h) >= 5 and len(ax_all_x):
            mod_at_bins = np.interp(ax_all_x, c_dt_h, c_fl)
            res_ppm = (ax_all_y - mod_at_bins) * 1e6
            ax_ar.errorbar(ax_all_x, res_ppm, yerr=ax_all_ye * 1e6, fmt="o", ms=3.5, color="#334155", elinewidth=0.9, capsize=1.2)
            ax_ar.axhline(0.0, color="#dc2626", lw=0.9, ls="--")
            rmax = max(float(np.percentile(np.abs(res_ppm), 95)) * 1.9, 150.0)
            ax_ar.set_ylim(-rmax, rmax)
        ax_a.set_xlim(-xlim_h, xlim_h)
    if len(c_dt_h) >= 5:
        ax_a.plot(c_dt_h, (c_fl - 1.0) * 1e6, color="#dc2626", lw=2.0, zorder=5, label="Mandel–Agol MCMC fit")
        dep_ppm = (1.0 - float(np.min(c_fl))) * 1e6
        ax_a.set_ylim(-max(dep_ppm * 1.75, 400.0), max(dep_ppm * 0.95, 300.0))

    ax_a.axhline(0.0, color="#cbd5e1", lw=0.8, ls=":")
    ax_a.set_title("A. Phase-Folded PDCSAP Transit & Limb-Darkened Mandel–Agol Fit", loc="left")
    ax_a.set_ylabel("Relative Flux (ppm)")
    ax_a.legend(loc="lower right", fontsize=7.3, frameon=True, facecolor="#ffffff", framealpha=0.92, edgecolor="#e2e8f0")
    ax_a.text(
        0.02, 0.06,
        f"z_ρ = {z_rho}σ  |  P(U-shape) = {round((u_prob or 0)*100, 1)}%\n"
        f"ΔBIC_flat = {ma.get('deltaBicFlat')}  |  u₁={ma.get('u1')}, u₂={ma.get('u2')}",
        transform=ax_a.transAxes, fontsize=7.3, color="#1e293b",
        bbox=dict(boxstyle="round,pad=0.28", facecolor="#f8fafc", edgecolor="#cbd5e1", alpha=0.92),
    )
    plt.setp(ax_a.get_xticklabels(), visible=False)
    ax_ar.set_xlabel("Time from Transit Midpoint (hours)")
    ax_ar.set_ylabel("Resid. (ppm)", fontsize=7.5)
    ax_ar.grid(True, alpha=0.25, lw=0.6)
    ax_a.grid(True, alpha=0.25, lw=0.6)

    # =========================================================================
    # PANEL B: Per-Transit O-C TTV Timeline & Depth/Systematics Stability
    # =========================================================================
    gs_b = gridspec.GridSpecFromSubplotSpec(2, 1, subplot_spec=outer[0, 1], height_ratios=[1.55, 1.0], hspace=0.14)
    ax_b1 = fig.add_subplot(gs_b[0])
    ax_b2 = fig.add_subplot(gs_b[1], sharex=ax_b1)

    transits = st_ttv.get("transits") or []
    sy = st_ttv.get("systematics") or {}
    tv = st_ttv.get("ttv") or {}

    if transits:
        # Plot against BJD - 2457000 (BTJD) so multi-year gaps are intuitive
        btjd = np.array([tr["tPredBjd"] - 2457000.0 for tr in transits], float)
        clean_m = np.array([bool(tr.get("clean")) for tr in transits], bool)
        ttv_m = np.array([tr.get("ocMin") is not None for tr in transits], bool)

        # O-C points
        if np.any(ttv_m):
            oc_x = btjd[ttv_m]
            oc_y = np.array([tr["ocMin"] for tr in transits if tr.get("ocMin") is not None], float)
            oc_e = np.array([tr["tMidErrMin"] for tr in transits if tr.get("ocMin") is not None], float)
            oc_c = clean_m[ttv_m]
            if np.any(oc_c):
                ax_b1.errorbar(oc_x[oc_c], oc_y[oc_c], yerr=oc_e[oc_c], fmt="o", ms=4.5, color="#0d9488", elinewidth=1.0, capsize=2.0, label="Clean transit O−C")
            if np.any(~oc_c):
                ax_b1.errorbar(oc_x[~oc_c], oc_y[~oc_c], yerr=oc_e[~oc_c], fmt="D", ms=4.5, color="#d97706", elinewidth=1.0, capsize=2.0, label="Near gap/dump/bkg")
            ymax = max(float(np.max(np.abs(oc_y) + oc_e)) * 1.25, 10.0)
            ax_b1.set_ylim(-min(ymax, 120.0), min(ymax, 120.0))
        else:
            ax_b1.text(0.5, 0.5, "Insufficient individual-transit SNR for O−C series", ha="center", va="center", transform=ax_b1.transAxes, color="#64748b")

        ax_b1.axhline(0.0, color="#64748b", lw=0.9, ls="--")

        # Per-transit depth stability
        deps = np.array([tr["depthPpm"] for tr in transits], float)
        derrs = np.array([tr["depthErrPpm"] for tr in transits], float)
        if np.any(clean_m):
            ax_b2.errorbar(btjd[clean_m], deps[clean_m], yerr=derrs[clean_m], fmt="o", ms=4.0, color="#0284c7", elinewidth=0.9, capsize=1.5, label="Clean")
        if np.any(~clean_m):
            ax_b2.errorbar(btjd[~clean_m], deps[~clean_m], yerr=derrs[~clean_m], fmt="D", ms=4.2, color="#d97706", elinewidth=0.9, capsize=1.5, label="Sys-flagged")
        dmean = tv.get("depthWeightedMeanPpm")
        if dmean is not None:
            ax_b2.axhline(float(dmean), color="#dc2626", lw=1.1, ls="--", label=f"Mean {dmean:.0f} ppm")
    else:
        ax_b1.text(0.5, 0.5, "No per-transit audit data", ha="center", va="center", transform=ax_b1.transAxes, color="#64748b")

    ax_b1.set_title("B. Per-Transit O−C TTV Timeline & Systematics / Depth Stability", loc="left")
    ax_b1.set_ylabel("O − C (min)")
    ax_b1.grid(True, alpha=0.25, lw=0.6)
    ax_b1.legend(loc="upper right", fontsize=7.0, frameon=True, facecolor="#ffffff", framealpha=0.9)
    ax_b1.text(
        0.02, 0.06,
        f"TTV: {tv.get('ttvFlag', '—')} (N={tv.get('nMeasuredTtv', 0)}/{tv.get('nTotalTransits', 0)}, "
        f"RMS={tv.get('ttvRmsMin')}m, χ²r={tv.get('chi2RedLinear')})\n"
        f"Sys: {str(sy.get('gate', '—')).upper()} (clean={sy.get('nCleanTransits')}/{sy.get('nTotalTransits')}, "
        f"dump={sy.get('nNearMomentumDump')}, gap={sy.get('nNearOrbitGap')}, bkgZ={sy.get('stackedBkgZ')})",
        transform=ax_b1.transAxes, fontsize=7.1, color="#1e293b",
        bbox=dict(boxstyle="round,pad=0.26", facecolor="#f8fafc", edgecolor="#cbd5e1", alpha=0.92),
    )
    plt.setp(ax_b1.get_xticklabels(), visible=False)
    ax_b2.set_xlabel("Transit Midpoint (BTJD = BJD − 2457000)")
    ax_b2.set_ylabel("Depth (ppm)", fontsize=7.8)
    ax_b2.grid(True, alpha=0.25, lw=0.6)
    ax_b2.legend(loc="upper right", fontsize=6.8, ncol=2, frameon=True, facecolor="#ffffff", framealpha=0.88)

    # =========================================================================
    # PANEL C: TPF Difference Image + SPOC Optimal Aperture + Gaia DR4 Stars
    # =========================================================================
    ax_c = fig.add_subplot(outer[1, 0])
    tp_path = _locate_tp_fits(rl, search_roots)
    wcs_c = None
    ap_mask = None
    c_title_extra = ""
    if tp_path is not None:
        img, ap_mask, wcs_c, c_title_extra, is_diff = _compute_tpf_diff(tp_path, per, t0, dur_d)
        if is_diff:
            vmax = max(float(np.nanpercentile(np.abs(img), 99)), 1.0)
            im = ax_c.imshow(img, origin="lower", cmap="coolwarm", vmin=-vmax, vmax=vmax, interpolation="nearest")
            cb = fig.colorbar(im, ax=ax_c, fraction=0.046, pad=0.03)
            cb.set_label("OOT − In-Transit Flux (e⁻/s)", fontsize=7.5)
        else:
            im = ax_c.imshow(np.log10(np.maximum(img, 1.0)), origin="lower", cmap="viridis", interpolation="nearest")
            cb = fig.colorbar(im, ax=ax_c, fraction=0.046, pad=0.03)
            cb.set_label("log₁₀ Flux (e⁻/s)", fontsize=7.5)
    else:
        # Fallback to LC HDU[2] aperture image
        lc_files = locate_lc_fits(rl, search_roots)
        if lc_files:
            with fits.open(lc_files[-1][1]) as hdul:
                ap_mask = np.asarray(hdul[2].data, np.int64)
                wcs_c = WCS(hdul[2].header)
                c_title_extra = f"SPOC Aperture Mask (S{lc_files[-1][0]})"
            im = ax_c.imshow((ap_mask & 2) > 0, origin="lower", cmap="slate_r" if False else "Blues", interpolation="nearest")
        else:
            ax_c.text(0.5, 0.5, "No local TPF/LC pixel stamp available", ha="center", va="center", transform=ax_c.transAxes)

    if ap_mask is not None:
        _draw_aperture_outline(ax_c, ap_mask, color="#facc15", lw=2.0)

    # Overlay Target + Nearby TRICERATOPS / Gaia DR4 stars via WCS
    if wcs_c is not None and ap_mask is not None:
        ny, nx = ap_mask.shape
        ra0, dec0 = star.get("ra"), star.get("dec")
        if ra0 is not None and dec0 is not None:
            px0, py0 = wcs_c.all_world2pix(float(ra0), float(dec0), 0)
            ax_c.scatter([px0], [py0], marker="*", s=180, color="#16a34a", edgecolor="#ffffff", lw=0.9, zorder=8, label="Target Star")
        # Nearby bright stars from TRICERATOPS
        nb_x, nb_y = [], []
        for ns in (tri.get("nearbyStars") or []):
            if str(ns.get("id")) == tic:
                continue
            sep = ns.get("sepArcsec")
            if sep is not None and float(sep) > 120:
                continue
            # Use ra/dec if present in nearbyStars else skip
            if ns.get("ra") is not None and ns.get("dec") is not None:
                px, py = wcs_c.all_world2pix(float(ns["ra"]), float(ns["dec"]), 0)
                if -0.5 <= px <= nx - 0.5 and -0.5 <= py <= ny - 0.5:
                    nb_x.append(px)
                    nb_y.append(py)
        # Also plot Gaia DR4 EBs within 60"
        eb_x, eb_y = [], []
        for eb in (dr4.get("eclipsingBinaries60") or []):
            if eb.get("ra") is not None and eb.get("dec") is not None:
                px, py = wcs_c.all_world2pix(float(eb["ra"]), float(eb["dec"]), 0)
                if -0.5 <= px <= nx - 0.5 and -0.5 <= py <= ny - 0.5:
                    eb_x.append(px)
                    eb_y.append(py)
        if nb_x:
            ax_c.scatter(nb_x, nb_y, marker="o", s=28, facecolor="none", edgecolor="#0f172a", lw=1.1, zorder=7, label="Nearby TIC stars")
        if eb_x:
            ax_c.scatter(eb_x, eb_y, marker="X", s=65, color="#dc2626", edgecolor="#ffffff", lw=0.8, zorder=9, label="Gaia DR4 EB (<60\")")
        ax_c.set_xlim(-0.5, nx - 0.5)
        ax_c.set_ylim(-0.5, ny - 0.5)
        ax_c.legend(loc="upper right", fontsize=7.0, frameon=True, facecolor="#ffffff", framealpha=0.88)

    ax_c.set_title(f"C. TESS Pixel Centroid & Aperture  ({c_title_extra})", loc="left")
    ax_c.set_xlabel("CCD Column (21\"/px)")
    ax_c.set_ylabel("CCD Row (21\"/px)")

    # =========================================================================
    # PANEL D: TRICERATOPS Scenario Bar Chart + Quantitative Summary Card
    # =========================================================================
    gs_d = gridspec.GridSpecFromSubplotSpec(2, 1, subplot_spec=outer[1, 1], height_ratios=[1.15, 1.15], hspace=0.22)
    ax_d1 = fig.add_subplot(gs_d[0])
    ax_d2 = fig.add_subplot(gs_d[1])
    ax_d2.axis("off")

    scenarios = tri.get("scenarios") or {}
    if isinstance(scenarios, dict):
        top_sc = sorted(
            [(str(k), float(v or 0.0)) for k, v in scenarios.items()],
            key=lambda kv: kv[1],
            reverse=True,
        )[:7]
    else:
        top_sc = sorted(
            [(str(s.get("id") or "?"), float(s.get("prob") or 0.0)) for s in scenarios],
            key=lambda kv: kv[1],
            reverse=True,
        )[:7]
    if top_sc:
        names = [k for k, _ in top_sc][::-1]
        probs = [p for _, p in top_sc][::-1]
        colors = []
        for sid, _ in top_sc[::-1]:
            if sid in ("TP", "PTP", "DTP"):
                colors.append("#059669")
            elif sid in ("STP", "BTP"):
                colors.append("#d97706")
            else:
                colors.append("#dc2626")
        bars = ax_d1.barh(names, probs, color=colors, edgecolor="#ffffff", height=0.68)
        ax_d1.set_xlim(0.0, 1.18)
        for bar, p in zip(bars, probs):
            lbl = f"{p*100:.2f}%" if p >= 0.0001 else f"{p:.1e}"
            ax_d1.text(min(p + 0.015, 1.02), bar.get_y() + bar.get_height() / 2, lbl, va="center", fontsize=7.4, color="#1e293b")
    ax_d1.set_title("D. TRICERATOPS Bayesian Scenario Probabilities & Vetting Summary", loc="left")
    ax_d1.set_xlabel("Posterior Probability")
    ax_d1.grid(True, axis="x", alpha=0.25, lw=0.6)

    # Bottom Summary Box
    cc_meta = tri.get("contrastCurveMeta") or {}
    if cc_meta:
        cc_str = f"{cc_meta.get('instrument')} ({cc_meta.get('rawFilter')}->{cc_meta.get('triceratopsFilt')}, Δm@0.5\"={cc_meta.get('dmagAt0p5')}, fid={cc_meta.get('exofopFid')})"
    elif tri.get("contrastCurve"):
        cc_str = f"Custom ({tri.get('contrastFilter')})"
    else:
        cc_str = "None (no tabular ExoFOP curve; conservative prior)"

    lit = fr.get("literatureAudit") or {}
    fpp_raw = tri.get("fppRawMean")
    fpp_20 = tri.get("fppMulti20")
    nfpp = tri.get("nfppMean")
    fpp_line = (
        f"FPP_raw = {fpp_raw:.5f}" if isinstance(fpp_raw, (int, float)) else f"FPP_raw = {fpp_raw}"
    )
    if isinstance(fpp_20, (int, float)):
        fpp_line += f"  |  FPP_multi(20×) = {fpp_20:.5f}"
    if isinstance(nfpp, (int, float)):
        fpp_line += f"  |  NFPP = {nfpp:.5f}"

    summary_lines = [
        f"TRICERATOPS : {fpp_line}",
        f"Contrast    : {cc_str}",
        f"Gaia DR4    : {str((dr4.get('gates') or {}).get('overall', '—')).upper()}  |  RUWE={dr4.get('ruwe')}  |  IPD_mp={dr4.get('ipdFracMultiPeak')}%  |  NSS={(dr4.get('nss') or {}).get('anyBinaryFlag')}  |  EBs<60\"={len(dr4.get('eclipsingBinaries60') or [])}",
        f"Systematics : {str(sy.get('gate', '—')).upper()}  |  Clean={sy.get('nCleanTransits')}/{sy.get('nTotalTransits')}  |  NearOrbit={sy.get('nearTessOrbit')}  |  TTV={tv.get('ttvFlag', '—')}",
        f"Literature  : {lit.get('status', 'UNAUDITED')}  |  ExoFOP Img={fr.get('exofopImagingCount', 0)}, Spec={fr.get('exofopSpectraCount', 0)}, SG1={fr.get('exofopSg1Count', 0)}",
        f"Next Step   : {fr.get('recommendedAction', '—')}",
    ]
    ax_d2.text(
        0.01, 0.96,
        "\n".join(summary_lines),
        transform=ax_d2.transAxes,
        va="top", ha="left",
        fontsize=7.6,
        family="DejaVu Sans Mono",
        linespacing=1.55,
        color="#0f172a",
        bbox=dict(boxstyle="round,pad=0.55", facecolor="#f8fafc", edgecolor="#94a3b8", lw=1.0),
    )

    png_path = run_dir / "vetting_summary.png"
    pdf_path = run_dir / "vetting_summary.pdf"
    fig.savefig(png_path, dpi=220, facecolor="#ffffff")
    fig.savefig(pdf_path, facecolor="#ffffff")
    plt.close(fig)

    if web_figures_dir is not None:
        web_figures_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(png_path, web_figures_dir / f"tic_{tic}_vetting.png")

    return png_path, pdf_path


def main() -> int:
    ap = argparse.ArgumentParser(description="Generate 4-panel publication vetting figures (PNG + PDF).")
    ap.add_argument("--run-dir", default="")
    ap.add_argument("--enrich-runs-dir", default="")
    ap.add_argument("--astro-work", default=str(DEFAULT_ASTRO_WORK))
    ap.add_argument("--fits-dir", action="append", type=Path, default=[], help="Additional directory to search for FITS (repeatable).")
    ap.add_argument("--web-figures-dir", default="")
    args = ap.parse_args()

    astro_work = Path(args.astro_work)
    web_dir = Path(args.web_figures_dir) if args.web_figures_dir else None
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
        png_p, pdf_p = render_vetting_figure(
            rd, astro_work=astro_work, web_figures_dir=web_dir, extra_fits_dirs=args.fits_dir
        )
        print(f"[FIG] {rd.name:28s} -> {png_p.name} ({png_p.stat().st_size // 1024} KB) + {pdf_p.name}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
