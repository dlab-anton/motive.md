"""All-sector local-linear PDCSAP/SAP deep vetter, LOSO stability, and WCS TPF radial profile check."""
from __future__ import annotations

import concurrent.futures as cf
import json
import math
import urllib.request
from pathlib import Path

import numpy as np
from astropy.io import fits

from ..cache import fetch_spoc_product, index_lookup_sectors
from ..config import AstroBoxPaths
from .bls_scan import rsig, transit_mask


def _local_linear_transits(
    t: np.ndarray,
    y: np.ndarray,
    period: float,
    t0: float,
    dur: float,
    center: float = 0.0,
) -> dict:
    """Measure undistorted transit depth via per-transit local-linear OOT detrending."""
    ok = np.isfinite(t) & np.isfinite(y) & (y > 0)
    t, y = t[ok], y[ok]
    if len(t) < 50:
        return {"ok": False}

    half_win = max(0.18, dur * 3.5)
    e_min = int(math.floor((t[0] - (t0 + center * period)) / period)) - 1
    e_max = int(math.ceil((t[-1] - (t0 + center * period)) / period)) + 1

    in_vals, odd_vals, even_vals, oot_res, tr_list = [], [], [], [], []
    for ep in range(e_min, e_max + 1):
        tc = t0 + (ep + center) * period
        w = np.abs(t - tc) <= half_win
        if w.sum() < 20:
            continue
        tw, yw = t[w] - tc, y[w]
        in_m = np.abs(tw) <= 0.5 * dur
        oot_m = (np.abs(tw) >= 0.65 * dur) & (np.abs(tw) <= half_win)
        if in_m.sum() < 3 or oot_m.sum() < 12:
            continue
        # Clip positive flares (> +3.5 sigma) in OOT before linear fit
        med_o = float(np.median(yw[oot_m]))
        sig_o = rsig(yw[oot_m])
        if np.isfinite(sig_o) and sig_o > 0:
            oot_clean = oot_m & (yw < med_o + 3.5 * sig_o) & (yw > med_o - 4.0 * sig_o)
            if oot_clean.sum() >= 10:
                oot_m = oot_clean
        slope, intercept = np.polyfit(tw[oot_m], yw[oot_m], 1)
        model = intercept + slope * tw
        if intercept <= 0 or np.any(model <= 0):
            continue
        norm = yw / model
        in_norm = norm[in_m]
        oot_norm = norm[oot_m]
        in_vals.append(in_norm)
        oot_res.append(oot_norm - 1.0)
        (even_vals if ep % 2 == 0 else odd_vals).append(in_norm)
        tr_sig = rsig(oot_norm)
        tr_dep = (1.0 - float(np.mean(in_norm))) * 1e6
        tr_z = tr_dep / (tr_sig * 1e6 / math.sqrt(len(in_norm))) if tr_sig > 0 else 0.0
        tr_list.append({"epoch": ep, "tc": round(tc, 5), "n_in": int(in_m.sum()), "dep_ppm": round(tr_dep, 1), "z": round(tr_z, 2)})

    if not in_vals or not oot_res:
        return {"ok": False}

    in_all = np.concatenate(in_vals)
    oot_all = np.concatenate(oot_res)
    sig = rsig(oot_all)
    dep = (1.0 - float(np.mean(in_all))) * 1e6
    err = (sig * 1e6) / math.sqrt(float(len(in_all))) if sig > 0 else float("nan")
    snr = dep / err if (np.isfinite(err) and err > 0) else 0.0

    oe_sig, odd_ppm, even_ppm = None, None, None
    if odd_vals and even_vals:
        oa, ea = np.concatenate(odd_vals), np.concatenate(even_vals)
        odd_ppm = (1.0 - float(np.mean(oa))) * 1e6
        even_ppm = (1.0 - float(np.mean(ea))) * 1e6
        if sig > 0:
            oe_sig = abs(odd_ppm - even_ppm) / (sig * 1e6 * math.hypot(1.0 / math.sqrt(len(oa)), 1.0 / math.sqrt(len(ea))))

    return {
        "ok": True,
        "n_transits": len(tr_list),
        "n_in": int(len(in_all)),
        "dep_ppm": round(dep, 2),
        "err_ppm": round(err, 2),
        "snr": round(snr, 2),
        "oot_sig_ppm": round(sig * 1e6, 1),
        "odd_ppm": round(odd_ppm, 1) if odd_ppm is not None else None,
        "even_ppm": round(even_ppm, 1) if even_ppm is not None else None,
        "oe_sigma": round(oe_sig, 2) if oe_sig is not None else None,
        "transits": tr_list,
    }


def deep_vet_arrays(
    tic: str,
    period: float,
    t0: float,
    dur_h: float,
    sector_data: list[dict],
    known_planets: list[tuple[float, float, float]] | None = None,
) -> dict:
    """All-sector local-linear PDCSAP/SAP + sec05 + LOSO deep vetting on in-memory arrays."""
    dur = dur_h / 24.0
    known_planets = known_planets or []
    clean_secs = []
    for sd in sector_data:
        t, fl, sp = sd["time"], sd["pdcsap"], sd["sap"]
        km = np.ones(len(t), dtype=bool)
        for kp, kt0, kdur_h in known_planets:
            km &= ~transit_mask(t, kp, kt0, max(0.04, kdur_h / 24.0) * 1.8)
        clean_secs.append({"sector": int(sd["sector"]), "time": t[km], "pdcsap": fl[km], "sap": sp[km]})

    t_all = np.concatenate([s["time"] for s in clean_secs]) if clean_secs else np.array([])
    p_all = np.concatenate([s["pdcsap"] for s in clean_secs]) if clean_secs else np.array([])
    s_all = np.concatenate([s["sap"] for s in clean_secs]) if clean_secs else np.array([])
    if len(t_all) < 50:
        return {"ok": False, "tic": tic, "error": "Insufficient data"}

    pdc = _local_linear_transits(t_all, p_all, period, t0, dur, 0.0)
    sap = _local_linear_transits(t_all, s_all, period, t0, dur, 0.0)
    sec05 = _local_linear_transits(t_all, p_all, period, t0, dur, 0.5)

    per_sector = []
    for s in clean_secs:
        rp = _local_linear_transits(s["time"], s["pdcsap"], period, t0, dur, 0.0)
        rs = _local_linear_transits(s["time"], s["sap"], period, t0, dur, 0.0)
        if rp.get("ok"):
            per_sector.append(
                {
                    "sector": s["sector"],
                    "n_tr": rp["n_transits"],
                    "pdc_ppm": rp["dep_ppm"],
                    "pdc_err": rp["err_ppm"],
                    "pdc_snr": rp["snr"],
                    "sap_ppm": rs.get("dep_ppm") if rs.get("ok") else None,
                    "sap_snr": rs.get("snr") if rs.get("ok") else None,
                }
            )

    # Leave-one-sector-out stability
    loso = []
    if len(clean_secs) >= 2:
        for drop in clean_secs:
            sub = [s for s in clean_secs if s["sector"] != drop["sector"]]
            r_sub = _local_linear_transits(
                np.concatenate([s["time"] for s in sub]),
                np.concatenate([s["pdcsap"] for s in sub]),
                period,
                t0,
                dur,
                0.0,
            )
            if r_sub.get("ok"):
                loso.append({"dropped_sector": drop["sector"], "dep_ppm": r_sub["dep_ppm"], "snr": r_sub["snr"]})

    return {
        "ok": True,
        "tic": tic,
        "period": period,
        "t0": t0,
        "dur_h": dur_h,
        "pdc": {k: v for k, v in pdc.items() if k != "transits"},
        "sap": {k: v for k, v in sap.items() if k != "transits"},
        "sec05": {k: v for k, v in sec05.items() if k != "transits"},
        "per_sector": per_sector,
        "loso_min_snr": min((x["snr"] for x in loso), default=None),
        "loso": loso,
        "transits": pdc.get("transits", []),
    }


def _tpf_radial_check(tpf_path: Path, period: float, t0: float, dur: float) -> dict:
    """Compute in-transit vs OOT difference image in e-/s/px across core, wing, and halo rings."""
    with fits.open(tpf_path, memmap=False) as hdus:
        d = hdus[1].data
        hh = hdus[1].header
        ap = np.array(hdus[2].data, dtype=int)
        bref = float(hh.get("BJDREFI", 2457000)) + float(hh.get("BJDREFF", 0))
        q0 = np.array(d["QUALITY"], dtype=int) == 0
        t = np.array(d["TIME"], dtype=float)[q0] + bref
        flux = np.array(d["FLUX"], dtype=float)[q0]

    ap_mask = (ap & 2) > 0
    in_m = transit_mask(t, period, t0, dur)
    oot_m = transit_mask(t, period, t0, dur * 5.0) & (~transit_mask(t, period, t0, dur * 1.4))
    if in_m.sum() < 3 or oot_m.sum() < 15:
        return {"ok": False, "reason": "no_transits_in_sector"}

    oot_img = np.nanmedian(flux[oot_m], axis=0)
    in_img = np.nanmean(flux[in_m], axis=0)
    diff = oot_img - in_img  # positive = dip in flux (e-/s/px)
    if not np.any(np.isfinite(diff)):
        return {"ok": False}

    # Locate brightest stellar pixel inside pipeline aperture
    masked_oot = np.where(ap_mask, oot_img, -np.inf)
    cy, cx = np.unravel_index(int(np.nanargmax(masked_oot)), oot_img.shape)
    py, px = np.unravel_index(int(np.nanargmax(np.where(np.isfinite(diff), diff, -np.inf))), diff.shape)
    yy, xx = np.indices(diff.shape)
    rr = np.hypot(yy - cy, xx - cx)

    def _ring_mean(r0: float, r1: float) -> float | None:
        m = (rr >= r0) & (rr <= r1) & np.isfinite(diff)
        return round(float(np.mean(diff[m])), 4) if m.sum() > 0 else None

    return {
        "ok": True,
        "peak_in_aperture": bool(ap_mask[py, px]),
        "peak_offset_px": round(float(math.hypot(py - cy, px - cx)), 2),
        "core_le_1px_eps": _ring_mean(0.0, 1.05),
        "wing_1p5_2p5px_eps": _ring_mean(1.5, 2.5),
        "halo_2p5_4px_eps": _ring_mean(2.5, 4.0),
    }


def _fetch_exofop_cached(paths: AstroBoxPaths, tic: str) -> dict | None:
    cache_p = paths.meta_cache / f"exofop_tic{tic}.json"
    if cache_p.exists():
        try:
            return json.loads(cache_p.read_text(encoding="utf-8"))
        except Exception:
            pass
    try:
        url = f"https://exofop.ipac.caltech.edu/tess/target.php?id={tic}&json"
        raw = urllib.request.urlopen(url, timeout=30).read()
        data = json.loads(raw.decode("utf-8"))
        cache_p.parent.mkdir(parents=True, exist_ok=True)
        cache_p.write_bytes(raw)
        return data
    except Exception:
        return None


def run_deep_vet(
    paths: AstroBoxPaths,
    tic: str,
    period: float,
    t0: float,
    dur_h: float,
    sectors: list[int] | None = None,
    known_planets: list[tuple[float, float, float]] | None = None,
    with_tpf: bool = False,
    with_catalogs: bool = False,
    out_dir: Path | None = None,
) -> dict:
    if not sectors:
        sectors = index_lookup_sectors(paths, [tic]).get(str(tic), [])
    if not sectors:
        t16 = f"{int(tic):016d}"
        sectors = sorted(int(p.parent.name[1:]) for p in paths.spoc_lc.glob(f"s*/tess*-{t16}-*-s_lc.fits"))
    if not sectors:
        return {"ok": False, "tic": tic, "error": "No sectors specified and none found in local index/cache."}

    with cf.ThreadPoolExecutor(max_workers=min(6, len(sectors))) as ex:
        fetched = list(ex.map(lambda sc: (sc, fetch_spoc_product(paths, tic, sc, "_lc.fits")), sectors))

    sector_data = []
    products = []
    for sec, got in fetched:
        if not got:
            continue
        uri, raw, dig, _ = got
        with fits.open(raw, memmap=False) as hdus:
            hh, d = hdus[1].header, hdus[1].data
            bref = float(hh.get("BJDREFI", 2457000)) + float(hh.get("BJDREFF", 0))
            q0 = np.array(d["QUALITY"], dtype=int) == 0
            tm = np.array(d["TIME"], dtype=float)[q0] + bref
            fl = np.array(d["PDCSAP_FLUX"], dtype=float)[q0]
            sp = np.array(d["SAP_FLUX"], dtype=float)[q0]
        sector_data.append({"sector": sec, "time": tm, "pdcsap": fl, "sap": sp})
        products.append({"sector": sec, "uri": uri, "sha256": dig})

    res = deep_vet_arrays(str(tic), period, t0, dur_h, sector_data, known_planets=known_planets)
    res["products"] = products

    if with_tpf and res.get("ok"):
        dur = dur_h / 24.0
        tpf_secs = [s["sector"] for s in res.get("per_sector", []) if s["n_tr"] > 0]
        tpf_out = []
        for sec in tpf_secs:
            got = fetch_spoc_product(paths, tic, sec, "_tp.fits")
            if got:
                chk = _tpf_radial_check(got[1], period, t0, dur)
                chk["sector"] = sec
                tpf_out.append(chk)
        res["tpf"] = tpf_out

    if with_catalogs:
        ef = _fetch_exofop_cached(paths, str(tic))
        if ef:
            res["exofop"] = {
                "tois": [x.get("toi") for x in (ef.get("tois") or [])],
                "ctois": [x.get("ctoi") for x in (ef.get("ctois") or [])],
                "n_imaging": len(ef.get("imaging") or []),
                "n_spectroscopy": len(ef.get("spectroscopy") or []),
            }

    if out_dir is not None:
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "deep-vet.json").write_text(json.dumps(res, indent=2) + "\n", encoding="utf-8")
        res["out_dir"] = str(out_dir)

    return res
