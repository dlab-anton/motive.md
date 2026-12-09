"""3-second forensic transit falsifier (48-bin phase curve, LS, P/2 & 2P, per-sector PDC/SAP/dBKG)."""
from __future__ import annotations

import concurrent.futures as cf
import math
from pathlib import Path

import numpy as np
from astropy.io import fits
from astropy.timeseries import LombScargle as LS

from ..cache import fetch_spoc_product, index_lookup_sectors
from ..config import AstroBoxPaths
from .bls_scan import detrend_segments, rsig, transit_mask


def audit_arrays(
    tic: str,
    period: float,
    t0: float,
    dur_h: float,
    sector_data: list[dict],
    known_planets: list[tuple[float, float, float]] | None = None,
) -> dict:
    """Run rapid forensic falsification diagnostics on per-sector light-curve arrays."""
    dur = dur_h / 24.0
    win = 0.24 if period < 0.6 else (1.1 if period > 18.0 else 0.6)
    known_planets = known_planets or []

    ts, fds, sds = [], [], []
    per_sector = []
    rot_harmonic_hits = 0

    for sd in sector_data:
        sec = int(sd["sector"])
        t, fl, sp, bk = sd["time"], sd["pdcsap"], sd["sap"], sd["bkg"]
        m = np.isfinite(t) & np.isfinite(fl) & (fl > 0)
        t, fl, sp, bk = t[m], fl[m], sp[m], bk[m]
        if len(t) < 200:
            continue

        # Mask known planets
        km = np.ones(len(t), dtype=bool)
        for kp, kt0, kdur_h in known_planets:
            km &= ~transit_mask(t, kp, kt0, max(0.04, kdur_h / 24.0) * 1.8)
        t, fl, sp, bk = t[km], fl[km], sp[km], bk[km]
        if len(t) < 200:
            continue

        # Raw Lomb-Scargle BEFORE detrending to detect stellar rotation harmonics
        idx_r = np.arange(0, len(t), max(1, len(t) // 3000))
        fr_r = np.linspace(0.1, 10.0, 10000)
        pw_r = LS(t[idx_r], fl[idx_r] / np.median(fl) - 1.0).power(fr_r)
        bi = int(np.nanargmax(pw_r))
        raw_ls_p = float(1.0 / fr_r[bi])
        raw_ls_pw = float(pw_r[bi])
        if raw_ls_pw >= 0.20:
            for mult in (1, 2, 3, 4, 5, 6):
                if abs(raw_ls_p - period * mult) / (period * mult) <= 0.015:
                    rot_harmonic_hits += 1
                    break

        fd = detrend_segments(t, fl / np.median(fl), 0.4, win, True, True)
        ok_s = np.isfinite(sp) & (sp > 0)
        sd_arr = np.full_like(fd, np.nan)
        if ok_s.sum() >= 100:
            sd_arr[ok_s] = detrend_segments(t[ok_s], sp[ok_s] / float(np.median(sp[ok_s])), 0.4, win, True, True)

        itr = transit_mask(t, period, t0, dur)
        oot = ~transit_mask(t, period, t0, dur * 2.4)
        if itr.sum() >= 3 and oot.sum() >= 50:
            s_p = rsig(fd[oot])
            d_p = (float(np.median(fd[oot])) - float(np.mean(fd[itr]))) * 1e6
            z_p = d_p / (s_p * 1e6 / math.sqrt(float(itr.sum()))) if s_p > 0 else 0.0
            d_s, z_s = None, None
            if (itr & ok_s).sum() >= 3 and (oot & ok_s).sum() >= 50:
                s_s = rsig(sd_arr[oot & ok_s])
                d_s = (float(np.median(sd_arr[oot & ok_s])) - float(np.mean(sd_arr[itr & ok_s]))) * 1e6
                z_s = d_s / (s_s * 1e6 / math.sqrt(float((itr & ok_s).sum()))) if s_s > 0 else 0.0
            ok_b = np.isfinite(bk)
            dbkg = (
                float(np.mean(bk[itr & ok_b]) - np.median(bk[oot & ok_b]))
                if (itr & ok_b).sum() >= 3 and (oot & ok_b).sum() >= 50
                else None
            )
            per_sector.append(
                {
                    "sector": sec,
                    "n_in": int(itr.sum()),
                    "pdc_ppm": round(d_p, 1),
                    "pdc_z": round(z_p, 2),
                    "sap_ppm": round(d_s, 1) if d_s is not None else None,
                    "sap_z": round(z_s, 2) if z_s is not None else None,
                    "dbkg": round(dbkg, 2) if dbkg is not None else None,
                    "raw_ls_p": round(raw_ls_p, 5),
                    "raw_ls_pw": round(raw_ls_pw, 3),
                }
            )
        ts.append(t)
        fds.append(fd)
        sds.append(sd_arr)

    if not ts:
        return {"ok": False, "tic": tic, "error": "No valid sector data"}

    t_all = np.concatenate(ts)
    f_all = np.concatenate(fds)
    s_all = np.concatenate(sds)
    sig = rsig(f_all)
    med = float(np.median(f_all))

    # 48-bin [0, 1) phase curve
    ph = ((t_all - t0) / period) % 1.0
    edges = np.linspace(0.0, 1.0, 49)
    oot_z_vals = []
    near_zero = []
    half_excl = max(0.06, min(0.15, (dur * 1.5) / period))
    for i in range(48):
        m = (ph >= edges[i]) & (ph < edges[i + 1])
        if m.sum() < 3:
            continue
        c = 0.5 * (edges[i] + edges[i + 1])
        d = (med - float(np.mean(f_all[m]))) * 1e6
        z = d / (sig * 1e6 / math.sqrt(float(m.sum()))) if sig > 0 else 0.0
        if half_excl < c < (1.0 - half_excl):
            oot_z_vals.append(abs(z))
        if c < 0.10 or c > 0.90:
            near_zero.append({"phase": round(c, 3), "ppm": round(d, 1), "z": round(z, 2)})
    oot_max_abs_z = round(max(oot_z_vals), 2) if oot_z_vals else 0.0

    # Multiples check (P/2, 1P, 2P, 3P)
    multiples = {}
    for mult, lab in ((0.5, "P/2"), (1.0, "1P"), (2.0, "2P"), (3.0, "3P")):
        pm = period * mult
        itr = transit_mask(t_all, pm, t0, dur)
        oot = ~transit_mask(t_all, pm, t0, dur * 2.4)
        if itr.sum() >= 3 and oot.sum() >= 50:
            d = (float(np.median(f_all[oot])) - float(np.mean(f_all[itr]))) * 1e6
            z = d / (sig * 1e6 / math.sqrt(float(itr.sum()))) if sig > 0 else 0.0
            multiples[lab] = {"period": round(pm, 6), "ppm": round(d, 1), "z": round(z, 2)}

    # Global SAP vs PDCSAP ratio
    itr_g = transit_mask(t_all, period, t0, dur)
    oot_g = ~transit_mask(t_all, period, t0, dur * 2.4)
    pdc_dep = (float(np.median(f_all[oot_g])) - float(np.mean(f_all[itr_g]))) * 1e6
    pdc_z = pdc_dep / (sig * 1e6 / math.sqrt(float(itr_g.sum()))) if (sig > 0 and itr_g.sum() > 0) else 0.0
    ok_sg = np.isfinite(s_all)
    sap_ratio = None
    if (itr_g & ok_sg).sum() >= 3 and (oot_g & ok_sg).sum() >= 50 and pdc_dep > 0:
        sap_dep = (float(np.median(s_all[oot_g & ok_sg])) - float(np.mean(s_all[itr_g & ok_sg]))) * 1e6
        sap_ratio = round(sap_dep / pdc_dep, 2)

    # Detrended Lomb-Scargle top 5 (explicit linear grid — fast!)
    idx = np.arange(0, len(t_all), max(1, len(t_all) // 8000))
    fr = np.linspace(0.2, 25.0, 25000)
    pw = LS(t_all[idx], f_all[idx] - 1.0).power(fr)
    top5 = np.argsort(pw)[-5:][::-1]
    ls_top = [{"freq": round(float(fr[i]), 4), "P": round(float(1.0 / fr[i]), 5), "power": round(float(pw[i]), 5)} for i in top5]

    reasons = []
    if oot_max_abs_z >= 4.0:
        reasons.append(f"SINUSOIDAL_OOT (48-bin OOT max |z|={oot_max_abs_z}s)")
    if rot_harmonic_hits >= max(1, len(per_sector) // 2):
        reasons.append(f"ROTATION_HARMONIC ({rot_harmonic_hits}/{len(per_sector)} sectors match raw LS multiple)")
    if sap_ratio is not None and not (0.50 <= sap_ratio <= 2.3):
        reasons.append(f"SAP_MISMATCH (SAP/PDC={sap_ratio})")
    if pdc_z < 5.0:
        reasons.append(f"WEAK_SIGNAL (global PDC z={round(pdc_z, 2)}s)")
    n_pos = sum(1 for s in per_sector if s["pdc_z"] >= 1.5)
    if len(per_sector) >= 3 and n_pos < max(2, len(per_sector) // 2):
        reasons.append(f"SECTOR_INCONSISTENT ({n_pos}/{len(per_sector)} sectors >= 1.5s)")
    if any((s["dbkg"] is not None and abs(s["dbkg"]) > 500.0) for s in per_sector):
        reasons.append("BACKGROUND_SPIKE (|dBKG| > 500 e-/s)")

    return {
        "ok": True,
        "tic": tic,
        "period": period,
        "t0": t0,
        "dur_h": dur_h,
        "verdict": "REJECT" if reasons else "PASS_FOR_DEEP_VET",
        "reasons": reasons,
        "global_pdc_ppm": round(pdc_dep, 1),
        "global_pdc_z": round(pdc_z, 2),
        "sap_pdc_ratio": sap_ratio,
        "oot_48bin_max_abs_z": oot_max_abs_z,
        "multiples": multiples,
        "ls_top5": ls_top,
        "per_sector": per_sector,
        "near_zero_bins": near_zero,
    }


def run_forensic_audit(
    paths: AstroBoxPaths,
    tic: str,
    period: float,
    t0: float,
    dur_h: float,
    sectors: list[int] | None = None,
    known_planets: list[tuple[float, float, float]] | None = None,
) -> dict:
    if not sectors:
        sectors = index_lookup_sectors(paths, [tic]).get(str(tic), [])
    if not sectors:
        # Fall back to scanning already-cached files in spoc_lc
        t16 = f"{int(tic):016d}"
        sectors = sorted(
            int(p.parent.name[1:])
            for p in paths.spoc_lc.glob(f"s*/tess*-{t16}-*-s_lc.fits")
        )
    if not sectors:
        return {"ok": False, "tic": tic, "error": "No sectors specified and none found in local index/cache."}

    with cf.ThreadPoolExecutor(max_workers=min(6, len(sectors))) as ex:
        fetched = list(ex.map(lambda sc: (sc, fetch_spoc_product(paths, tic, sc, "_lc.fits")), sectors))

    sector_data = []
    for sec, got in fetched:
        if not got:
            continue
        _, raw, _, _ = got
        with fits.open(raw, memmap=False) as hdus:
            hh, d = hdus[1].header, hdus[1].data
            bref = float(hh.get("BJDREFI", 2457000)) + float(hh.get("BJDREFF", 0))
            q0 = np.array(d["QUALITY"], dtype=int) == 0
            tm = np.array(d["TIME"], dtype=float)[q0] + bref
            fl = np.array(d["PDCSAP_FLUX"], dtype=float)[q0]
            sp = np.array(d["SAP_FLUX"], dtype=float)[q0]
            bk = np.array(d["SAP_BKG"], dtype=float)[q0] if "SAP_BKG" in d.names else np.full(len(tm), np.nan)
        sector_data.append({"sector": sec, "time": tm, "pdcsap": fl, "sap": sp, "bkg": bk})

    return audit_arrays(str(tic), period, t0, dur_h, sector_data, known_planets=known_planets)
