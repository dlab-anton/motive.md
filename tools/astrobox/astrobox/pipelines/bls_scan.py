"""Multi-core cached masked SPOC 2-min BLS search pipeline (standard, usp, outer modes)."""
from __future__ import annotations

import concurrent.futures as cf
import json
import math
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from astropy.io import fits
from astropy.timeseries import BoxLeastSquares as BLS, LombScargle as LS

from ..cache import fetch_spoc_product
from ..config import AstroBoxPaths

MODE_PRESETS = {
    "standard": {
        "pmin": 0.52,
        "pmax": 20.0,
        "max_periods": 35000,
        "durs": [0.035, 0.055, 0.085, 0.12, 0.16],
        "win": 0.60,
        "edge": 0.22,
        "min_tr": 3,
        "max_dur_frac": 0.125,
    },
    "usp": {
        "pmin": 0.18,
        "pmax": 0.52,
        "max_periods": 45000,
        "durs": [0.012, 0.018, 0.026, 0.036, 0.050],
        "win": 0.24,
        "edge": 0.18,
        "min_tr": 12,
        "max_dur_frac": 0.20,
    },
    "outer": {
        "pmin": 20.0,
        "pmax": 65.0,
        "max_periods": 35000,
        "durs": [0.055, 0.085, 0.12, 0.18, 0.27],
        "win": 1.10,
        "edge": 0.30,
        "min_tr": 2,
        "max_dur_frac": 0.04,
    },
}


def rsig(x: np.ndarray) -> float:
    return float(1.4826 * np.median(np.abs(x - np.median(x)))) if len(x) >= 3 else float("nan")


def transit_mask(t: np.ndarray, period: float, t0: float, dur: float, center: float = 0.0) -> np.ndarray:
    phase = (((t - t0) / period - center + 0.5) % 1.0) - 0.5
    return np.abs(phase * period) <= 0.5 * dur


def is_harmonic(period: float, known_ps: list[float], tol: float = 0.0025) -> bool:
    for pk in known_ps:
        if pk >= 5000.0 or pk <= 0.0:
            continue
        for a in (1, 2, 3, 4):
            for b in (1, 2, 3, 4, 5, 6):
                target = pk * a / b
                if abs(period - target) / target <= tol:
                    return True
    return False


def running_median(t: np.ndarray, y: np.ndarray, win: float = 0.6, mask_dips: bool = True) -> np.ndarray:
    n = len(t)
    if n < 20 or (t[-1] - t[0]) <= win:
        return np.full(n, float(np.median(y)))
    knots = np.arange(t[0], t[-1] + win / 12.0, win / 6.0)
    if len(knots) < 2:
        return np.full(n, float(np.median(y)))

    def _calc(mask: np.ndarray) -> np.ndarray:
        tv, yv = t[mask], y[mask]
        if len(tv) < 10:
            return np.full(n, float(np.median(y)))
        left = np.searchsorted(tv, knots - 0.5 * win, "left")
        right = np.searchsorted(tv, knots + 0.5 * win, "right")
        vals = np.array([np.median(yv[a:b]) if (b - a) >= 5 else np.nan for a, b in zip(left, right)])
        ok = np.isfinite(vals)
        return np.interp(t, knots[ok], vals[ok]) if np.any(ok) else np.full(n, float(np.median(yv)))

    base = _calc(np.ones(n, dtype=bool))
    if mask_dips:
        s = rsig(y - base)
        if np.isfinite(s) and s > 0:
            keep = ((y - base) > -2.5 * s) & ((y - base) < 3.5 * s)
            if keep.sum() >= 15:
                base = _calc(keep)
    return base


def trim_edges(t: np.ndarray, gap: float = 0.4, edge: float = 0.22) -> np.ndarray:
    keep = np.ones(len(t), dtype=bool)
    edges = np.concatenate(([0], np.where(np.diff(t) > gap)[0] + 1, [len(t)]))
    for a, b in zip(edges[:-1], edges[1:]):
        if (b - a) < 20 or (t[b - 1] - t[a]) <= 2.5 * edge:
            keep[a:b] = False
        else:
            keep[a:b] = (t[a:b] >= t[a] + edge) & (t[a:b] <= t[b - 1] - edge)
    return keep


def detrend_segments(
    t: np.ndarray, y: np.ndarray, gap: float = 0.4, win: float = 0.6, divide: bool = True, mask_dips: bool = True
) -> np.ndarray:
    out = np.empty_like(y, dtype=float)
    edges = np.concatenate(([0], np.where(np.diff(t) > gap)[0] + 1, [len(t)]))
    for a, b in zip(edges[:-1], edges[1:]):
        bs = running_median(t[a:b], y[a:b], win, mask_dips)
        out[a:b] = (y[a:b] / bs) if divide else (y[a:b] - bs)
    return out


def prewhite_rotation(t: np.ndarray, f: np.ndarray) -> tuple[np.ndarray, float | None]:
    y = f - 1.0
    if len(t) < 300:
        return f, None
    step = max(1, len(t) // 4000)
    fr, pw = LS(t[::step], y[::step]).autopower(minimum_frequency=0.4, maximum_frequency=6.7, samples_per_peak=5)
    bi = int(np.nanargmax(pw))
    if float(pw[bi]) < 0.15:
        return f, None
    f0 = float(fr[bi])
    X = np.column_stack(
        [np.ones(len(t))]
        + [fn(2.0 * np.pi * k * f0 * (t - t[0])) for k in (1, 2, 3) for fn in (np.cos, np.sin)]
    )
    coef, *_ = np.linalg.lstsq(X, y, rcond=None)
    res = y - X @ coef
    s = rsig(res)
    if np.isfinite(s) and s > 0:
        keep = (res > -2.5 * s) & (res < 3.5 * s)
        if keep.sum() >= 200:
            coef, *_ = np.linalg.lstsq(X[keep], y[keep], rcond=None)
    return 1.0 + (y - X @ coef), round(1.0 / f0, 5)


def mask_known_planets(t: np.ndarray, f: np.ndarray, dy: np.ndarray, kpls: list[dict]) -> tuple[np.ndarray, list[dict]]:
    mask = np.ones(len(t), dtype=bool)
    infos: list[dict] = []
    for pl in kpls:
        kp = float(pl["P"])
        kt0 = float(pl.get("T0", 0.0))
        kdur = max(0.04, min(0.28, float(pl.get("durH", 2.4)) / 24.0))
        if kt0 <= 0.0:
            infos.append({"refP": round(kp, 6), "refT0": 0.0, "refSnr": None})
            continue
        if kp >= 5000.0:
            mask &= np.abs(t - kt0) > 0.95 * kdur
            infos.append({"refP": round(kp, 1), "refT0": round(kt0, 5), "refSnr": None})
            continue
        mask &= ~transit_mask(t, kp, kt0, kdur * 1.8)
        if 0.18 <= kp < float(t[-1] - t[0]) * 0.45 and mask.sum() > 300:
            hw, ng = (0.003, 2500) if kt0 < 2458325.0 else (0.0008, 1500)
            res = BLS(t, f, dy=dy).power(
                np.linspace(kp * (1.0 - hw), kp * (1.0 + hw), ng),
                [kdur * 0.8, kdur, kdur * 1.2],
                objective="snr",
            )
            bi = int(np.nanargmax(res.power))
            rp, rt0, rdur = float(res.period[bi]), float(res.transit_time[bi]), float(res.duration[bi])
            mask &= ~transit_mask(t, rp, rt0, max(rdur, kdur) * 1.8)
            infos.append({"refP": round(rp, 6), "refT0": round(rt0, 5), "refSnr": round(float(res.power[bi]), 2)})
        else:
            infos.append({"refP": round(kp, 6), "refT0": round(kt0, 5), "refSnr": None})
    return mask, infos


def run_bls(
    t: np.ndarray,
    f: np.ndarray,
    dy: np.ndarray,
    pmin: float,
    pmax: float,
    durs: np.ndarray,
    max_periods: int,
    bad_ps: list[float],
) -> dict:
    span = float(t[-1] - t[0])
    epmax = min(pmax, max(pmin + 0.5, span / 2.0))
    model = BLS(t, f, dy=dy)
    f0, f1 = 1.0 / epmax, 1.0 / pmin
    ng = max(2000, min(max_periods, int(math.ceil((f1 - f0) / (0.25 * float(durs[0]) / max(span * span, 1.0)))) + 1))
    grid = 1.0 / np.linspace(f0, f1, ng)[::-1]
    pwr = np.array(model.power(grid, durs, objective="snr").power, dtype=float)
    fin = np.isfinite(pwr)
    if not np.any(fin):
        raise ValueError("BLS returned no finite power")
    med, sp = float(np.nanmedian(pwr[fin])), rsig(pwr[fin])
    psel = pwr.copy()
    for bp in bad_ps:
        for mul in (0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1.0, 4 / 3, 1.5, 2.0, 3.0, 4.0):
            psel[np.abs(grid - bp * mul) / (bp * mul) <= 0.012] = -1e9
    p0 = float(grid[int(np.nanargmax(psel))])
    d_lo = float(durs[0]) * 0.75
    d_hi = min(float(durs[-1]) * 1.25, p0 * 0.14)
    fine = model.power(
        np.linspace(max(pmin, p0 * 0.995), min(epmax, p0 * 1.005), 1000),
        np.linspace(d_lo, max(d_lo + 0.005, d_hi), 10),
        objective="snr",
    )
    fpw = np.array(fine.power, dtype=float)
    fi = int(np.nanargmax(fpw))
    pk = float(fpw[fi])
    return {
        "P": round(float(fine.period[fi]), 6),
        "T0": round(float(fine.transit_time[fi]), 5),
        "durH": round(float(fine.duration[fi] * 24.0), 3),
        "durD": float(fine.duration[fi]),
        "blsSnr": round(pk, 2),
        "sde": round(float((pk - med) / sp if sp > 0 else 0.0), 2),
        "ng": int(ng),
    }


def vet_peak(
    t: np.ndarray,
    f: np.ndarray,
    sap: np.ndarray,
    sec: np.ndarray,
    c1: np.ndarray,
    c2: np.ndarray,
    pk: dict,
    kps: list[float],
) -> dict:
    p, t0, dur = pk["P"], pk["T0"], pk["durD"]
    itr = transit_mask(t, p, t0, dur)
    oot = ~transit_mask(t, p, t0, dur * 2.5)
    if itr.sum() < 5 or oot.sum() < 50:
        return {"ok": False}
    om, os_ = float(np.median(f[oot])), rsig(f[oot])
    dep = max(0.0, om - float(np.mean(f[itr])))
    derr = os_ / math.sqrt(float(itr.sum()))
    snr = dep / derr if derr > 0 else 0.0

    eidx = np.round((t[itr] - t0) / p).astype(int)
    snrs, ov, ev = [], [], []
    for ep in sorted(set(int(e) for e in eidx)):
        m = eidx == ep
        if m.sum() >= 3:
            v = f[itr][m]
            snrs.append(max(0.0, (om - float(np.mean(v))) / (os_ / math.sqrt(float(m.sum())))) if os_ > 0 else 0.0)
            (ev if ep % 2 == 0 else ov).append(v)
    ssq = sum(s * s for s in snrs)
    mfrac = (max(s * s for s in snrs) / ssq) if ssq > 0 else 1.0

    oe = {"st": "inconclusive", "sig": None}
    if ov and ev:
        oa, ea = np.concatenate(ov), np.concatenate(ev)
        do, de = om - float(np.mean(oa)), om - float(np.mean(ea))
        oes = abs(do - de) / math.hypot(os_ / math.sqrt(len(oa)), os_ / math.sqrt(len(ea))) if os_ > 0 else 0.0
        oe = {"st": "pass" if oes < 3.0 else "fail", "sig": round(oes, 2), "odd": round(do * 1e6, 1), "even": round(de * 1e6, 1)}

    sc = {"st": "inconclusive", "sig": None}
    sm = transit_mask(t, p, t0, dur, 0.5)
    if sm.sum() >= 5:
        ds = om - float(np.mean(f[sm]))
        ss = ds / (os_ / math.sqrt(float(sm.sum()))) if os_ > 0 else 0.0
        rat = ds / dep if dep > 0 else 0.0
        sc = {"st": "fail" if ((ss >= 3.5 and rat >= 0.25) or ss <= -3.5) else "pass", "sig": round(ss, 2), "rat": round(rat, 2)}

    flc = {"st": "inconclusive"}
    sh = transit_mask(t, p, t0, dur * 2.5) & (~transit_mask(t, p, t0, dur * 1.15))
    if sh.sum() >= 10 and dep > 0:
        dsh = om - float(np.mean(f[sh]))
        ss = dsh / (os_ / math.sqrt(float(sh.sum()))) if os_ > 0 else 0.0
        sr = dsh / dep
        flc = {"st": "fail" if (ss >= 4.0 and sr >= 0.30) else "pass", "sig": round(ss, 2), "rat": round(sr, 2)}

    npos = 0
    for s in set(int(x) for x in sec):
        ms_i = (sec == s) & itr
        ms_o = (sec == s) & oot
        if ms_i.sum() >= 5 and ms_o.sum() >= 50:
            se = rsig(f[ms_o]) / math.sqrt(float(ms_i.sum()))
            if se > 0 and (float(np.median(f[ms_o]) - np.mean(f[ms_i])) / se) >= 2.0:
                npos += 1

    sap_c = {"st": "not-run"}
    vs = np.isfinite(sap)
    if (itr & vs).sum() >= 5 and (oot & vs).sum() >= 50:
        rs = float(np.median(sap[oot & vs]) - np.mean(sap[itr & vs])) / dep if dep > 0 else 0.0
        sap_c = {"st": "pass" if 0.50 <= rs <= 2.6 else "fail", "rat": round(rs, 2)}

    cen_c = {"st": "not-run"}
    vc = np.isfinite(c1) & np.isfinite(c2)
    if (itr & vc).sum() >= 5 and (oot & vc).sum() >= 50:
        nv = float((itr & vc).sum())
        dx = float(np.mean(c1[itr & vc]) - np.median(c1[oot & vc]))
        dy_ = float(np.mean(c2[itr & vc]) - np.median(c2[oot & vc]))
        ex, ey = rsig(c1[oot & vc]) / math.sqrt(nv), rsig(c2[oot & vc]) / math.sqrt(nv)
        cs = math.hypot(dx / ex if ex > 0 else 0.0, dy_ / ey if ey > 0 else 0.0)
        sx = math.hypot(dx, dy_)
        cen_c = {"st": "fail" if ((cs >= 6.0 and sx >= 0.0014) or (cs >= 4.0 and sx >= 0.004)) else "pass", "px": round(sx, 5), "sig": round(cs, 2)}

    return {
        "ok": True,
        "dep": round(dep * 1e6, 1),
        "derr": round(derr * 1e6, 1),
        "snr": round(snr, 2),
        "oot": round(os_ * 1e6, 1),
        "nTr": len(snrs),
        "mFrac": round(mfrac, 3),
        "secGe2": npos,
        "harm": is_harmonic(p, kps),
        "oe": oe,
        "sec": sc,
        "flat": flc,
        "sap": sap_c,
        "cen": cen_c,
    }


def classify_peak(pk: dict, vt: dict, n_sec: int, min_tr: int, max_dur_frac: float) -> str:
    if not vt.get("ok") or vt.get("harm"):
        return "KNOWN_ALIAS"
    snr, sde, ntr = vt["snr"], pk["sde"], vt["nTr"]
    fails = [k for k in ("oe", "sec", "flat", "cen", "sap") if vt[k]["st"] == "fail"]
    if (
        snr >= 8.0
        and sde >= 7.5
        and ntr >= min_tr
        and not fails
        and vt["mFrac"] <= 0.48
        and vt["secGe2"] >= min(2, n_sec)
        and (pk["durD"] / pk["P"]) <= max_dur_frac
    ):
        return "PROMISING"
    if fails and snr >= 7.0:
        return "FALSE_POSITIVE"
    if (
        snr >= 7.0
        and sde >= 6.5
        and ntr >= min_tr
        and vt["mFrac"] <= 0.56
        and vt["cen"]["st"] != "fail"
        and (pk["durD"] / pk["P"]) <= max_dur_frac * 1.1
    ):
        return "MARGINAL"
    return "NULL"


def scan_host_arrays(
    tic: str,
    toi: str,
    sector_data: list[dict],
    kpls: list[dict],
    mode: str = "standard",
    pmin: float | None = None,
    pmax: float | None = None,
    max_periods: int | None = None,
) -> dict:
    """Core array-level host scanner (directly testable on synthetic light curves without network/FITS)."""
    cfg = MODE_PRESETS[mode]
    p0 = cfg["pmin"] if pmin is None else pmin
    p1 = cfg["pmax"] if pmax is None else pmax
    mp = cfg["max_periods"] if max_periods is None else max_periods
    durs = np.array(cfg["durs"], dtype=float)
    win, edge = float(cfg["win"]), float(cfg["edge"])
    kps = [float(x["P"]) for x in kpls]

    recs, cols = [], ([], [], [], [], [], [], [])
    for sd in sector_data:
        sec = int(sd["sector"])
        tm, fl, fe, sp = sd["time"], sd["pdcsap"], sd["err"], sd["sap"]
        c1, c2 = sd["c1"], sd["c2"]
        kp = np.isfinite(tm) & np.isfinite(fl) & (fl > 0) & np.isfinite(fe) & (fe > 0)
        if int(kp.sum()) < 200:
            continue
        ix = np.argsort(tm[kp])
        tk, fk, ek, sk, c1k, c2k = [a[kp][ix] for a in (tm, fl, fe, sp, c1, c2)]
        em = trim_edges(tk, 0.4, edge)
        if int(em.sum()) < 200:
            continue
        tk, fk, ek, sk, c1k, c2k = [a[em] for a in (tk, fk, ek, sk, c1k, c2k)]
        med = float(np.median(fk))
        fd = detrend_segments(tk, fk / med, 0.4, win, True, True)
        fs = rsig(fd)
        nf = fd < (1.0 + 4.5 * fs) if (np.isfinite(fs) and fs > 0) else np.ones(len(tk), dtype=bool)
        tk, fd, ek, sk, c1k, c2k = [a[nf] for a in (tk, fd, ek / med, sk, c1k, c2k)]
        fd, prot = prewhite_rotation(tk, fd)
        sd_det = np.full_like(sk, np.nan)
        c1d, c2d = np.full_like(c1k, np.nan), np.full_like(c2k, np.nan)
        vs = np.isfinite(sk) & (sk > 0)
        vc = np.isfinite(c1k) & np.isfinite(c2k)
        if vs.sum() >= 100:
            sd_det[vs], _ = prewhite_rotation(tk[vs], detrend_segments(tk[vs], sk[vs] / float(np.median(sk[vs])), 0.4, win, True, True))
        if vc.sum() >= 100:
            c1d[vc] = detrend_segments(tk[vc], c1k[vc], 0.4, win, False, False)
            c2d[vc] = detrend_segments(tk[vc], c2k[vc], 0.4, win, False, False)
        for arr_list, val in zip(cols, (tk, fd, ek, sd_det, np.full(len(tk), sec, dtype=int), c1d, c2d)):
            arr_list.append(val)
        recs.append({"uri": sd["uri"], "sha256": sd["sha256"], "sector": sec, "kept": len(tk), "rotP": prot})

    if not recs:
        return {"tic": tic, "toi": toi, "status": "no-data", "products": []}

    t, f, dy, sap, sa, c1, c2 = (np.concatenate(c) for c in cols)
    act, kinfo = mask_known_planets(t, f, dy, kpls)
    best, passes, bad_ps = None, [], []
    rank = {"PROMISING": 4, "MARGINAL": 3, "FALSE_POSITIVE": 2, "NULL": 1, "KNOWN_ALIAS": 0}
    for k in range(2):
        if act.sum() < 200:
            break
        pk = run_bls(t[act], f[act], dy[act], p0, p1, durs, mp, bad_ps)
        vt = vet_peak(t[act], f[act], sap[act], sa[act], c1[act], c2[act], pk, kps)
        fl = classify_peak(pk, vt, len(recs), cfg["min_tr"], cfg["max_dur_frac"])
        passes.append({"p": k + 1, "st": fl, "peak": pk, "vet": vt})
        if best is None or (rank[fl], vt.get("snr", 0.0)) > (rank[best["st"]], best["vet"].get("snr", 0.0)):
            best = passes[-1]
        if fl in ("FALSE_POSITIVE", "KNOWN_ALIAS"):
            bad_ps.append(pk["P"])
        act &= ~transit_mask(t, pk["P"], pk["T0"], pk["durD"] * 1.5)
        if vt.get("sec", {}).get("st") == "fail":
            act &= ~transit_mask(t, pk["P"], pk["T0"], pk["durD"] * 1.5, 0.5)

    return {
        "tic": tic,
        "toi": toi,
        "knownP": kps,
        "knownRef": kinfo,
        "status": best["st"] if best else "NULL",
        "sectors": [r["sector"] for r in recs],
        "products": recs,
        "peak": best["peak"] if best else {},
        "vet": best["vet"] if best else {},
        "passes": passes,
    }


def scan_host(
    paths: AstroBoxPaths,
    item: dict,
    max_sectors: int,
    mode: str = "standard",
    pmin: float | None = None,
    pmax: float | None = None,
    max_periods: int | None = None,
) -> dict:
    tic = str(item["tic"])
    secs = item["lcSectors"][-max_sectors:]
    kpls = item.get("knownPlanets") or (
        [{"P": item["knownP"], "T0": item["knownT0"], "durH": item.get("knownDurH", 2.4)}]
        if "knownP" in item
        else []
    )
    with cf.ThreadPoolExecutor(max_workers=min(6, max(1, len(secs)))) as ex:
        fetched = list(ex.map(lambda sc: (sc, fetch_spoc_product(paths, tic, sc, "_lc.fits")), secs))

    sector_data: list[dict] = []
    cache_hits = 0
    for sec, got in fetched:
        if not got:
            continue
        uri, raw, dig, hit = got
        cache_hits += int(hit)
        with fits.open(raw, memmap=False) as hdus:
            ph, lc = hdus[0].header, hdus[1]
            hh, d = lc.header, lc.data
            if str(ph.get("TICID", hh.get("TICID", ""))).strip() != tic or int(ph.get("SECTOR", hh.get("SECTOR", -1))) != sec:
                continue
            bref = float(hh.get("BJDREFI", ph.get("BJDREFI", 0))) + float(hh.get("BJDREFF", ph.get("BJDREFF", 0)))
            if str(hh.get("TIMESYS", ph.get("TIMESYS", ""))).upper() != "TDB" or abs(bref - 2457000.0) > 1e-6:
                continue
            ql = np.array(d["QUALITY"], dtype=int)
            q0 = ql == 0
            tm = np.array(d["TIME"], dtype=float)[q0] + bref
            fl = np.array(d["PDCSAP_FLUX"], dtype=float)[q0]
            fe = np.array(d["PDCSAP_FLUX_ERR"], dtype=float)[q0]
            sp = np.array(d["SAP_FLUX"], dtype=float)[q0]
            c1 = np.array(d["MOM_CENTR1"], dtype=float)[q0] if "MOM_CENTR1" in d.names else np.full(len(tm), np.nan)
            c2 = np.array(d["MOM_CENTR2"], dtype=float)[q0] if "MOM_CENTR2" in d.names else np.full(len(tm), np.nan)
        sector_data.append(
            {"sector": sec, "uri": uri, "sha256": dig, "time": tm, "pdcsap": fl, "err": fe, "sap": sp, "c1": c1, "c2": c2}
        )

    res = scan_host_arrays(tic, str(item.get("toi", "")), sector_data, kpls, mode=mode, pmin=pmin, pmax=pmax, max_periods=max_periods)
    res["cacheHits"] = cache_hits
    return res


def _worker_call(args_tuple: tuple) -> dict:
    root_str, item, max_sec, mode, pmin, pmax, max_p = args_tuple
    try:
        return scan_host(AstroBoxPaths(Path(root_str)), item, max_sec, mode=mode, pmin=pmin, pmax=pmax, max_periods=max_p)
    except Exception as exc:
        return {"tic": str(item["tic"]), "toi": str(item.get("toi", "")), "status": "error", "error": str(exc), "products": []}


def run_cohort_scan(
    paths: AstroBoxPaths,
    cohort_path: Path,
    start: int = 0,
    count: int = 12,
    max_sectors: int = 10,
    mode: str = "standard",
    workers: int = 4,
    pmin: float | None = None,
    pmax: float | None = None,
    max_periods: int | None = None,
    out_dir: Path | None = None,
) -> dict:
    cohort = json.loads(cohort_path.read_text(encoding="utf-8"))[start : start + count]
    jobs = [(str(paths.root), item, max_sectors, mode, pmin, pmax, max_periods) for item in cohort]
    nw = max(1, min(workers, len(jobs)))
    if nw == 1:
        results = [_worker_call(j) for j in jobs]
    else:
        with cf.ProcessPoolExecutor(max_workers=nw) as ex:
            results = list(ex.map(_worker_call, jobs))

    for r in results:
        pk, vt = r.get("peak", {}), r.get("vet", {})
        print(
            f"TIC {r['tic']} ({r['toi']}) S{r.get('sectors', [])} [c={r.get('cacheHits', 0)}]: "
            f"{r['status']} P={pk.get('P')} dep={vt.get('dep')}ppm SNR={vt.get('snr')} SDE={pk.get('sde')}",
            file=sys.stderr,
            flush=True,
        )

    promising = [r for r in results if r["status"] == "PROMISING"]
    marginal = [r for r in results if r["status"] == "MARGINAL"]
    fp = [r for r in results if r["status"] == "FALSE_POSITIVE"]
    summary = {
        "ok": True,
        "mode": mode,
        "workers": nw,
        "scanned": len(results),
        "cache_hits_total": sum(int(r.get("cacheHits", 0)) for r in results),
        "counts": {"PROMISING": len(promising), "MARGINAL": len(marginal), "FALSE_POSITIVE": len(fp)},
        "hits": [
            {
                "tic": r["tic"],
                "toi": r["toi"],
                "status": r["status"],
                "sectors": r.get("sectors", []),
                "P": r.get("peak", {}).get("P"),
                "T0": r.get("peak", {}).get("T0"),
                "durH": r.get("peak", {}).get("durH"),
                "dep_ppm": r.get("vet", {}).get("dep"),
                "snr": r.get("vet", {}).get("snr"),
                "sde": r.get("peak", {}).get("sde"),
            }
            for r in promising + marginal
        ],
    }

    if out_dir is not None:
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "run-log.json").write_text(
            json.dumps(
                {
                    "utc": datetime.now(timezone.utc).isoformat(),
                    "mode": mode,
                    "workers": nw,
                    "batch": [str(c["tic"]) for c in cohort],
                    "results": results,
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
        summary["out_dir"] = str(out_dir)

    return summary
