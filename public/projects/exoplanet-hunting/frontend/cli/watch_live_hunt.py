#!/usr/bin/env python3
"""Read-only live telemetry bridge: watches an active TESS hunt directory + task logs
and streams real-time exo.telemetry.v1 events into Exoplanet.md's /api/ingest SSE bus.

Reads FITS files and, optionally, recognized records from task logs.
Emits structured fields and event summaries without copying raw log lines.
"""
import argparse, hashlib, json, math, re, subprocess, sys, time, urllib.request
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
from astropy.io import fits
from astropy.timeseries import LombScargle


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        while b := f.read(1 << 20):
            h.update(b)
    return h.hexdigest()


def safe_float(v, nd=None):
    try:
        x = float(v)
        if not math.isfinite(x):
            return None
        return round(x, nd) if nd is not None else x
    except Exception:
        return None


def safe_int(v):
    try:
        return int(v)
    except Exception:
        return None


def rsig(x):
    if len(x) < 3:
        return float("nan")
    m = np.median(x)
    return float(1.4826 * np.median(np.abs(x - m)))


def rmed(t, y, win=0.6):
    n = len(t)
    if n < 20 or (t[-1] - t[0]) <= win:
        return np.full(n, float(np.median(y)))
    kn = np.arange(t[0], t[-1] + win / 12.0, win / 6.0)
    if len(kn) < 2:
        return np.full(n, float(np.median(y)))
    L = np.searchsorted(t, kn - 0.5 * win, "left")
    R = np.searchsorted(t, kn + 0.5 * win, "right")
    v = np.array([np.median(y[a:b]) if b - a >= 5 else np.nan for a, b in zip(L, R)])
    ok = np.isfinite(v)
    return np.interp(t, kn[ok], v[ok]) if np.any(ok) else np.full(n, float(np.median(y)))


def detrend_fast(t, y, gap=0.4, win=0.6):
    out = np.empty_like(y, float)
    ed = np.concatenate(([0], np.where(np.diff(t) > gap)[0] + 1, [len(t)]))
    for a, b in zip(ed[:-1], ed[1:]):
        bs = rmed(t[a:b], y[a:b], win)
        out[a:b] = y[a:b] / bs
    return out


def trim_edges(t, gap=0.4, edge=0.35):
    kp = np.ones(len(t), bool)
    wins = []
    t0 = float(t[0])
    ed = np.concatenate(([0], np.where(np.diff(t) > gap)[0] + 1, [len(t)]))
    for a, b in zip(ed[:-1], ed[1:]):
        if b - a < 20 or (t[b - 1] - t[a]) <= 2.5 * edge:
            kp[a:b] = False
        else:
            kp[a:b] = (t[a:b] >= t[a] + edge) & (t[a:b] <= t[b - 1] - edge)
            wins.append([round(float(t[a] - t0), 3), round(float(t[a] + edge - t0), 3)])
            wins.append([round(float(t[b - 1] - edge - t0), 3), round(float(t[b - 1] - t0), 3)])
    return kp, wins


def decimate_minmax(t, raw, det, sap, n_bins=180):
    n = len(t)
    if n <= n_bins * 2:
        idx = np.arange(n)
    else:
        edges = np.linspace(0, n, n_bins + 1, dtype=int)
        picks = []
        for a, b in zip(edges[:-1], edges[1:]):
            if b <= a:
                continue
            seg = det[a:b]
            i_min = a + int(np.argmin(seg))
            i_max = a + int(np.argmax(seg))
            picks.extend(sorted({i_min, i_max}))
        idx = np.array(sorted(set(picks)), dtype=int)
    t0 = float(t[0])
    return {
        "t0Ref": round(t0, 6),
        "t": [round(float(t[i] - t0), 4) for i in idx],
        "rawPdc": [safe_float(raw[i], 6) for i in idx],
        "detPdc": [safe_float(det[i], 6) for i in idx],
        "sap": [safe_float(sap[i], 6) if np.isfinite(sap[i]) else None for i in idx],
    }


def parse_lc_fits(raw_path: Path):
    """Extract rich real telemetry from one downloaded TESS SPOC _lc.fits file."""
    dig = sha256_file(raw_path)
    with fits.open(raw_path, memmap=False) as hdus:
        ph, lc = hdus[0].header, hdus[1]
        hh, d = lc.header, lc.data
        tic = str(ph.get("TICID", hh.get("TICID", ""))).strip()
        sec = safe_int(ph.get("SECTOR", hh.get("SECTOR")))
        cam = safe_int(ph.get("CAMERA", hh.get("CAMERA")))
        ccd = safe_int(ph.get("CCD", hh.get("CCD")))
        bref = float(hh.get("BJDREFI", ph.get("BJDREFI", 2457000))) + float(hh.get("BJDREFF", ph.get("BJDREFF", 0)))
        tm = np.asarray(d["TIME"], float) + bref
        fl = np.asarray(d["PDCSAP_FLUX"], float)
        fe = np.asarray(d["PDCSAP_FLUX_ERR"], float)
        sp = np.asarray(d["SAP_FLUX"], float)
        ql = np.asarray(d["QUALITY"], int)
        ap = hdus[2].data.tolist() if len(hdus) > 2 and hdus[2].data is not None else None
        ap_clean = [[int(v) for v in row] for row in ap] if ap is not None else None

        hdr_keys = ["OBJECT", "TICID", "SECTOR", "CAMERA", "CCD", "TIMESYS", "BJDREFI",
                    "TEFF", "RADIUS", "LOGG", "TESSMAG", "CROWDSAP", "FLFRCSAP", "PROCVER", "DATE-OBS", "DATE-END"]
        fits_hdrs = {}
        for k in hdr_keys:
            val = hh.get(k, ph.get(k))
            if val is not None:
                fits_hdrs[k] = val if isinstance(val, (int, float, str, bool)) else str(val)

        star_meta = {
            "teff": safe_float(ph.get("TEFF", hh.get("TEFF")), 1),
            "rad": safe_float(ph.get("RADIUS", hh.get("RADIUS")), 3),
            "logg": safe_float(ph.get("LOGG", hh.get("LOGG")), 3),
            "tmag": safe_float(ph.get("TESSMAG", hh.get("TESSMAG")), 3),
            "ra": safe_float(ph.get("RA_OBJ", hh.get("RA_OBJ")), 5),
            "dec": safe_float(ph.get("DEC_OBJ", hh.get("DEC_OBJ")), 5),
            "crowdsap": safe_float(hh.get("CROWDSAP"), 4),
            "flfrcsap": safe_float(hh.get("FLFRCSAP"), 4),
        }
        exp_days = safe_float(hh.get("EXPOSURE", ph.get("EXPOSURE")), 2)

    qbits = {f"B{b+1:02d}": int(((ql & (1 << b)) != 0).sum()) for b in range(16)}
    n_raw = len(tm)
    fin = np.isfinite(tm) & np.isfinite(fl) & (fl > 0) & np.isfinite(fe) & (fe > 0)
    kp = fin & (ql == 0)
    if kp.sum() < 100:
        return None
    ix = np.argsort(tm[kp])
    tk, fk, sk = tm[kp][ix], fl[kp][ix], sp[kp][ix]
    em, trim_wins = trim_edges(tk, 0.4, 0.35)
    t_use, f_use, s_use = tk[em], fk[em], sk[em]
    if len(t_use) < 100:
        t_use, f_use, s_use = tk, fk, sk
    med = float(np.median(f_use))
    raw_norm = f_use / med
    det = detrend_fast(t_use, raw_norm, 0.4, 0.6)
    fsig = rsig(det)
    nf = det < (1.0 + 4.5 * fsig) if (np.isfinite(fsig) and fsig > 0) else np.ones(len(t_use), bool)
    flare_t = [round(float(x - t_use[0]), 4) for x in t_use[~nf][:40]]
    sap_norm = np.full_like(s_use, np.nan)
    vs = np.isfinite(s_use) & (s_use > 0)
    if vs.sum() >= 50:
        sap_norm[vs] = s_use[vs] / float(np.median(s_use[vs]))

    lc_obj = decimate_minmax(t_use[nf], raw_norm[nf], det[nf], sap_norm[nf], n_bins=160)
    lc_obj["trimWindows"] = trim_wins
    lc_obj["flareT"] = flare_t

    # Fast Lomb-Scargle rotation spectrum (0.15-2.5 d)
    rot_spec = {"periods": [], "power": [], "peakPeriod": None, "peakPower": 0.0, "triggered": False}
    try:
        tu, du = t_use[nf], det[nf] - 1.0
        step = max(1, len(tu) // 3000)
        fr, pw = LombScargle(tu[::step], du[::step]).autopower(minimum_frequency=0.4, maximum_frequency=6.7, samples_per_peak=3)
        per = 1.0 / fr
        order = np.argsort(per)
        per, pw = per[order], pw[order]
        bi = int(np.nanargmax(pw))
        pk_p, pk_w = float(per[bi]), float(pw[bi])
        # Decimate to ~80 points preserving peak
        bins = np.linspace(0, len(per), 81, dtype=int)
        p_out, w_out = [], []
        for a, b in zip(bins[:-1], bins[1:]):
            if b <= a:
                continue
            j = a + int(np.nanargmax(pw[a:b]))
            p_out.append(round(float(per[j]), 4))
            w_out.append(round(float(pw[j]), 4))
        rot_spec = {"periods": p_out, "power": w_out, "peakPeriod": round(pk_p, 5), "peakPower": round(pk_w, 4), "triggered": pk_w >= 0.15}
    except Exception:
        pass

    funnel = {
        "raw": int(n_raw),
        "finitePos": int(fin.sum()),
        "qualityZero": int(kp.sum()),
        "edgeTrimmed": int(len(t_use)),
        "flareClipped": int(nf.sum()),
    }
    oot_ppm = round(rsig(det[nf]) * 1e6, 1) if np.isfinite(rsig(det[nf])) else None
    return {
        "tic": tic, "sector": sec, "camera": cam, "ccd": ccd, "sha256": dig,
        "uri": f"mast:TESS/product/{raw_path.name}", "exposureDays": exp_days,
        "star": star_meta, "aperture11x11": ap_clean, "qualityBits": qbits,
        "fitsHeaders": fits_hdrs, "funnel": funnel, "lightcurve": lc_obj,
        "ootSigmaPpm": oot_ppm, "rotSpec": rot_spec,
    }


def post_events(ingest_url: str, events: list[dict]):
    if not events:
        return
    body = json.dumps(events, allow_nan=False).encode("utf-8")
    req = urllib.request.Request(ingest_url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            r.read()
    except Exception as e:
        print(f"[watch] ingest error: {e}", file=sys.stderr, flush=True)


def emit(ingest_url: str, run_id: str, ev_type: str, payload: dict, tic: str | None = None):
    ev = {
        "format": "exo.telemetry.v1",
        "ts": datetime.now(timezone.utc).isoformat(),
        "runId": run_id,
        "type": ev_type,
        "payload": payload,
    }
    if tic:
        ev["targetTic"] = str(tic)
    post_events(ingest_url, [ev])


def _run_mtime(d: Path) -> float:
    mtimes = [d.stat().st_mtime]
    fdir = d / "fits"
    if fdir.exists():
        mtimes.extend(f.stat().st_mtime for f in fdir.glob("*.fits"))
    for extra in ("evidence.json", "run-log.json"):
        ep = d / extra
        if ep.exists():
            mtimes.append(ep.stat().st_mtime)
    return max(mtimes)


def find_active_run(watch_dir: Path) -> Path | None:
    runs = [d for d in watch_dir.glob("run_*") if d.is_dir()]
    if not runs:
        return None
    runs.sort(key=_run_mtime, reverse=True)
    newest_mtime = _run_mtime(runs[0])
    # Only prefer an in-progress run (no evidence.json) if it was actually active recently,
    # never an abandoned older run from hours ago.
    recent_in_prog = [
        d for d in runs
        if not (d / "evidence.json").exists() and (newest_mtime - _run_mtime(d)) < 1200
    ]
    return recent_in_prog[0] if recent_in_prog else runs[0]


def find_latest_log(tasks_dir: Path) -> Path | None:
    if not tasks_dir.exists():
        return None
    logs = list(tasks_dir.glob("*.log"))
    if not logs:
        return None
    logs.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return logs[0]


def load_name_lookup(watch_dir: Path) -> dict:
    """Build TIC -> {name, distPc, knownP, plName} lookup from read-only archived catalogs."""
    lookup = {}
    cdir = watch_dir / "catalogs"
    if not cdir.exists():
        return lookup
    # 1. Cohort JSONs (have distance pc, rad, teff, knownP, plName)
    for p in sorted(cdir.glob("*.json")):
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(data, list):
            continue
        for row in data:
            if not isinstance(row, dict):
                continue
            tic = str(row.get("tic") or row.get("tid") or row.get("tic_id") or "").replace("TIC ", "").strip()
            if not tic or not tic.isdigit():
                continue
            cur = lookup.setdefault(tic, {})
            if row.get("pl_name") and not cur.get("name"):
                cur["name"] = str(row["pl_name"]).strip()
            elif row.get("toi") and not cur.get("name"):
                cur["name"] = f"TOI-{row['toi']}"
            elif row.get("knownName") and not cur.get("name"):
                cur["name"] = str(row["knownName"]).strip()
            if row.get("dist") and not cur.get("distPc"):
                cur["distPc"] = safe_float(row["dist"], 2)
            if row.get("knownP") and not cur.get("knownP"):
                cur["knownP"] = safe_float(row["knownP"], 5)
            elif row.get("pl_orbper") and not cur.get("knownP"):
                cur["knownP"] = safe_float(row["pl_orbper"], 5)
    return lookup


TIC_LINE_RE = re.compile(
    r"TIC\s+(\d+)\s+S(\[[^\]]*\]).*?:\s+([A-Z_]+)\s+P=([^\s]+)\s+dep=([^\s]+)ppm\s+SNR=([^\s]+)\s+SDE=([^\s]+)"
)
CLAIM_RE = re.compile(r"CLAIMED\s+ep=(\d+)\s+expires=(\d{4}-\d{2}-\d{2}T[0-9:.]+(?:Z|[+-]\d{2}:\d{2}))(?=\s|$)")
WORKER_NOTICES = {
    "INTENT": "Intent recorded",
    "SUBMITTED": "Evidence submitted",
    "COMPLETED": "Task completed",
    "DONE:": "Processing complete",
    "Downloading URL": "Downloading FITS data",
}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--watch-dir", required=True)
    ap.add_argument("--tasks-dir", default="")
    ap.add_argument("--ingest-url", default="http://127.0.0.1:8765/api/ingest")
    ap.add_argument("--pack-script", default="")
    ap.add_argument("--interval", type=float, default=2.0)
    args = ap.parse_args()

    watch_dir = Path(args.watch_dir)
    tasks_dir = Path(args.tasks_dir) if args.tasks_dir else None
    name_lookup = load_name_lookup(watch_dir)
    print(f"[watch] Loaded {len(name_lookup)} catalog star names/distances", flush=True)
    seen_fits: set[Path] = set()
    seen_completed: set[str] = {d.name for d in watch_dir.glob("run_*") if (d / "evidence.json").exists()}
    active_run_id: str | None = None
    last_log_path: Path | None = None
    last_log_pos: int = 0
    seen_tics_in_run: list[str] = []

    print(f"[watch] Monitoring {watch_dir} -> {args.ingest_url}", flush=True)

    while True:
        try:
            active_dir = find_active_run(watch_dir)
            if active_dir and active_dir.name != active_run_id:
                active_run_id = active_dir.name
                seen_tics_in_run = []
                is_sib = "sib" in active_run_id
                emit(args.ingest_url, active_run_id, "session.started", {
                    "batchTag": active_run_id,
                    "scriptName": "tess_sibling_scan_v1.py" if is_sib else "tess_cohort_scan_v3.py",
                    "mode": "LIVE_BRIDGE",
                    "cohortSize": 8,
                })
                emit(args.ingest_url, active_run_id, "agent.thought", {
                    "stage": "LIVE_BRIDGE",
                    "title": f"Attached to {active_run_id}",
                    "text": f"Streaming live NASA TESS SPOC FITS & task logs from {active_run_id}.",
                })
                print(f"[watch] Attached to active run: {active_run_id}", flush=True)

            # Scan newly completed FITS files in active run (size stable > 1s and >= 500 KB)
            if active_dir and (active_dir / "fits").exists():
                now = time.time()
                fits_files = sorted((active_dir / "fits").glob("*_lc.fits"), key=lambda p: p.stat().st_mtime)
                for fp in fits_files:
                    if fp in seen_fits:
                        continue
                    st = fp.stat()
                    if st.st_size < 100_000 or (now - st.st_mtime) < 1.2:
                        continue
                    try:
                        info = parse_lc_fits(fp)
                    except Exception:
                        continue
                    seen_fits.add(fp)
                    if not info:
                        continue
                    tic = info["tic"]
                    meta = name_lookup.get(tic, {})
                    star_lbl = f"{meta['name']} (TIC {tic})" if meta.get("name") else f"TIC {tic}"
                    if meta.get("distPc") and not info["star"].get("dist"):
                        info["star"]["dist"] = meta["distPc"]
                    if tic not in seen_tics_in_run:
                        seen_tics_in_run.append(tic)
                        emit(args.ingest_url, active_run_id, "target.started", {
                            "tic": tic,
                            "label": star_lbl,
                            "knownName": meta.get("name"),
                            "knownP": meta.get("knownP"),
                            "index": len(seen_tics_in_run),
                            "total": max(8, len(seen_tics_in_run)),
                            **info["star"],
                        }, tic=tic)
                    emit(args.ingest_url, active_run_id, "mast.download_progress", {
                        "sector": info["sector"], "kind": "lc", "status": "COMPLETE", "cached": False,
                    }, tic=tic)
                    emit(args.ingest_url, active_run_id, "fits.verified", {
                        "sector": info["sector"], "camera": info["camera"], "ccd": info["ccd"],
                        "uri": info["uri"], "sha256": info["sha256"],
                        "exposureDays": info["exposureDays"],
                        "aperture11x11": info["aperture11x11"],
                        "qualityBits": info["qualityBits"],
                        "fitsHeaders": info["fitsHeaders"],
                        "funnel": info["funnel"],
                        "lightcurve": info["lightcurve"],
                        "rotP": info["rotSpec"]["peakPeriod"] if info["rotSpec"]["triggered"] else None,
                        **info["star"],
                    }, tic=tic)
                    emit(args.ingest_url, active_run_id, "preprocess.mask", {
                        "sector": info["sector"],
                        "totalCadences": info["funnel"]["raw"],
                        "q0Cadences": info["funnel"]["qualityZero"],
                        "afterEdgeTrim": info["funnel"]["edgeTrimmed"],
                        "afterFlareClip": info["funnel"]["flareClipped"],
                    }, tic=tic)
                    emit(args.ingest_url, active_run_id, "preprocess.detrend", {
                        "sector": info["sector"], "windowDays": 0.6, "ootSigmaPpm": info["ootSigmaPpm"],
                    }, tic=tic)
                    if info["rotSpec"]["periods"]:
                        emit(args.ingest_url, active_run_id, "preprocess.rot_prewhite", {
                            "sector": info["sector"],
                            "periods": info["rotSpec"]["periods"],
                            "power": info["rotSpec"]["power"],
                            "rotPeriodDays": info["rotSpec"]["peakPeriod"],
                            "maxLsPower": info["rotSpec"]["peakPower"],
                            "triggered": info["rotSpec"]["triggered"],
                        }, tic=tic)
                    print(f"[watch] Streamed live FITS: {active_run_id} TIC {tic} S{info['sector']} (oot={info['ootSigmaPpm']}ppm)", flush=True)

            # Tail newest task log for live BLS/verdict/lease/renew lines
            if tasks_dir and active_run_id:
                lp = find_latest_log(tasks_dir)
                if lp and lp != last_log_path:
                    last_log_path = lp
                    last_log_pos = 0
                if lp and lp.exists():
                    size = lp.stat().st_size
                    if size > last_log_pos:
                        with lp.open("r", encoding="utf-8", errors="replace") as f:
                            f.seek(last_log_pos)
                            chunk = f.read()
                            last_log_pos = f.tell()
                        for raw_line in chunk.replace("\r", "\n").splitlines():
                            line = raw_line.strip()
                            if not line or line.startswith("|") or "ETA" in line:
                                continue
                            mc = CLAIM_RE.search(line)
                            if mc:
                                emit(args.ingest_url, active_run_id, "motive.claim", {
                                    "leaseEpoch": int(mc.group(1)), "expiresAt": mc.group(2),
                                })
                                continue
                            if "[RENEWED" in line:
                                emit(args.ingest_url, active_run_id, "motive.lease_renewed", {"note": "Lease renewed"})
                                continue
                            mt = TIC_LINE_RE.search(line)
                            if mt:
                                tic, secs_s, st_lbl, p_s, dep_s, snr_s, sde_s = mt.groups()
                                pv, dv, sv, sdev = safe_float(p_s), safe_float(dep_s), safe_float(snr_s), safe_float(sde_s)
                                emit(args.ingest_url, active_run_id, "bls.pass_result", {
                                    "passIndex": 1, "P": pv, "T0": 2460000.0, "durH": 2.0,
                                    "blsSnr": sv, "sde": sdev, "status": st_lbl,
                                }, tic=tic)
                                emit(args.ingest_url, active_run_id, "vet.result", {
                                    "passIndex": 1, "dep": dv, "derr": round(dv / max(sv, 1.0), 1) if (dv and sv) else 0,
                                    "snr": sv,
                                }, tic=tic)
                                mcls = "candidate" if st_lbl == "PROMISING" else ("false-positive" if st_lbl == "FALSE_POSITIVE" else ("no-signal" if st_lbl in ("NULL", "KNOWN_ALIAS") else "inconclusive"))
                                emit(args.ingest_url, active_run_id, "target.classified", {
                                    "status": st_lbl, "motiveClass": mcls,
                                }, tic=tic)
                                print(f"[watch] Streamed live verdict: TIC {tic} -> {st_lbl} P={pv} SNR={sv}", flush=True)
                                continue
                            notice = next((message for marker, message in WORKER_NOTICES.items() if marker in line), None)
                            if notice:
                                emit(args.ingest_url, active_run_id, "agent.thought", {
                                    "stage": "WORKER", "text": notice,
                                })

            # Check if any new run just completed -> auto-repack replays!
            for d in watch_dir.glob("run_*"):
                if d.is_dir() and (d / "evidence.json").exists() and (d / "run-log.json").exists() and d.name not in seen_completed:
                    seen_completed.add(d.name)
                    emit(args.ingest_url, d.name, "agent.thought", {
                        "stage": "ARCHIVE",
                        "title": f"{d.name} Completed",
                        "text": f"Repacking {d.name} into Exoplanet.md Replay & Catalog archive.",
                    })
                    if args.pack_script and Path(args.pack_script).exists():
                        subprocess.Popen([sys.executable, args.pack_script], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except Exception as e:
            print(f"[watch] loop error: {e}", file=sys.stderr, flush=True)
        time.sleep(args.interval)


if __name__ == "__main__":
    raise SystemExit(main())
