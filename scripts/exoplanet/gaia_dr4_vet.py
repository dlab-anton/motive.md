#!/usr/bin/env python3
"""Live ESA Gaia DR4 Astrometry, Non-Single Star (NSS), EB & Transit Vetting Module."""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime
import json
import math
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

GAIA_TAP_URL = "https://gea.esac.esa.int/tap-server/tap/sync"


def _tap_query(adql: str, timeout: int = 45, retries: int = 3) -> list[dict[str, Any]]:
    data = urllib.parse.urlencode({
        "REQUEST": "doQuery",
        "LANG": "ADQL",
        "FORMAT": "json",
        "QUERY": adql,
    }).encode("utf-8")
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(GAIA_TAP_URL, data=data, headers={"User-Agent": "ExoplanetMD-GaiaDR4/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                payload = json.loads(r.read().decode("utf-8"))
            cols = [m["name"] for m in payload.get("metadata", [])]
            rows = []
            for raw in payload.get("data", []):
                row = {}
                for k, v in zip(cols, raw):
                    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
                        row[k] = None
                    else:
                        row[k] = v
                rows.append(row)
            return rows
        except Exception as exc:
            last_err = exc
            if attempt + 1 < retries:
                time.sleep(2.0 * (attempt + 1))
    assert last_err is not None
    raise last_err


def _period_matches(p_a: float | None, p_b: float | None, tol: float = 0.03) -> str | None:
    if not p_a or not p_b or p_a <= 0 or p_b <= 0:
        return None
    for mult, label in ((1.0, "1x"), (2.0, "2x"), (0.5, "0.5x")):
        if abs(p_a - p_b * mult) / (p_b * mult) <= tol:
            return label
    return None


def _safe_float(v: Any, nd: int | None = None) -> float | None:
    if v is None:
        return None
    try:
        fv = float(v)
        if math.isnan(fv) or math.isinf(fv):
            return None
        return round(fv, nd) if nd is not None else fv
    except Exception:
        return None


def query_dr4(
    ra: float,
    dec: float,
    period_days: float | None = None,
    tic: int | str | None = None,
    radius_arcsec: float = 60.0,
    cache_dir: Path | None = None,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Query live ESA Gaia DR4 tables for host & nearby (<60\") binary, EB, rotation & transit flags."""
    cpath = None
    if cache_dir is not None and tic is not None:
        cache_dir.mkdir(parents=True, exist_ok=True)
        cpath = cache_dir / f"tic_{tic}_dr4.json"
        if not force_refresh and cpath.exists() and cpath.stat().st_size > 100:
            cached = json.loads(cpath.read_text(encoding="utf-8"))
            if cached.get("status") == "ok" and cached.get("release") == "Gaia DR4":
                return cached

    rad_deg = radius_arcsec / 3600.0
    q_src = f"""
    SELECT TOP 80
      source_id, ra, dec, parallax, parallax_error, phot_g_mean_mag, bp_rp,
      ruwe, ipd_frac_multi_peak, ipd_gof_harmonic_amplitude,
      astrometric_excess_noise, fraction_double_lined,
      phot_variable_flag, phot_variable_best_class, phot_variable_score,
      teff, radial_velocity, radial_velocity_error,
      DISTANCE(POINT({ra:.7f}, {dec:.7f}), POINT(ra, dec)) * 3600.0 AS sep_arcsec
    FROM gaiadr4.gaia_source
    WHERE CONTAINS(POINT(ra, dec), CIRCLE({ra:.7f}, {dec:.7f}, {rad_deg:.6f})) = 1
    ORDER BY sep_arcsec ASC
    """
    try:
        sources = _tap_query(q_src, timeout=45, retries=3)
    except Exception as exc:
        return {
            "release": "Gaia DR4",
            "status": "error",
            "error": str(exc),
            "utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }

    if not sources:
        return {
            "release": "Gaia DR4",
            "status": "not_found",
            "utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }

    # Pick closest bright match within 8" as target (handles high-PM stars between J2000/J2016/J2017.5)
    near_host = [s for s in sources if (s.get("sep_arcsec") or 999.0) <= 8.0]
    if near_host:
        host = min(near_host, key=lambda s: (s.get("phot_g_mean_mag") if s.get("phot_g_mean_mag") is not None else 99.0))
        if (host.get("sep_arcsec") or 99.0) > 4.0 and (near_host[0].get("sep_arcsec") or 99.0) <= 2.5:
            # Prefer exact positional match if brightest within 8" is actually a separate neighbor
            if (near_host[0].get("phot_g_mean_mag") or 99.0) - (host.get("phot_g_mean_mag") or 99.0) < 3.0:
                host = near_host[0]
    else:
        host = sources[0]

    host_id = int(host["source_id"])
    all_ids = [int(s["source_id"]) for s in sources]
    id_by_sid = {int(s["source_id"]): s for s in sources}
    ids_csv = ",".join(str(i) for i in all_ids)

    def safe_sub(adql: str) -> list[dict[str, Any]]:
        try:
            return _tap_query(adql, timeout=35, retries=2)
        except Exception:
            return []

    sub_queries = {
        "nss_orb": (
            f"SELECT source_id, solution_type, subtype, period, period_error, eccentricity, "
            f"inclination, significance, semi_major_axis, g_luminosity_ratio "
            f"FROM gaiadr4.nss_two_body_orbit WHERE source_id = {host_id}"
        ),
        "nss_acc": (
            f"SELECT source_id, solution_type, significance, ruwe, gof "
            f"FROM gaiadr4.nss_acceleration_astro WHERE source_id = {host_id}"
        ),
        "nss_pair": (
            f"SELECT source_id, source_id_secondary, solution_type, separation, separation_au "
            f"FROM gaiadr4.nss_resolved_pair WHERE source_id IN ({ids_csv})"
        ),
        "nss_mass": (
            f"SELECT source_id, m1, m2, m2_lower, m2_upper, fluxratio, exoplanet_candidate_hrd_proba, lowmass_candidate_hrd_proba, flag "
            f"FROM gaiadr4.nss_masses WHERE source_id = {host_id}"
        ),
        "exo_cands": (
            f"SELECT source_id, gaia_candidate_id, gaia_confirmed_id, known_system, origin, solution_type, comments "
            f"FROM gaiadr4.gaia_exoplanet_candidates WHERE source_id IN ({ids_csv})"
        ),
        "var_trans": (
            f"SELECT source_id, transit_period, transit_depth, transit_duration, transit_reference_time, num_in_transit "
            f"FROM gaiadr4.vari_planetary_transit WHERE source_id IN ({ids_csv})"
        ),
        "var_eb": (
            f"SELECT source_id, frequency, frequency_error, derived_primary_ecl_depth, "
            f"derived_secondary_ecl_depth, global_ranking, model_type, sample_classification "
            f"FROM gaiadr4.vari_eclipsing_binary WHERE source_id IN ({ids_csv})"
        ),
        "var_rot": (
            f"SELECT source_id, best_rotation_period, best_rotation_period_error, best_rotation_period_fap "
            f"FROM gaiadr4.vari_rotation_modulation WHERE source_id = {host_id}"
        ),
    }
    sub_res: dict[str, list[dict[str, Any]]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        futs = {ex.submit(safe_sub, q): k for k, q in sub_queries.items()}
        for fut in concurrent.futures.as_completed(futs):
            sub_res[futs[fut]] = fut.result()

    nss_orb = sub_res.get("nss_orb", [])
    nss_acc = sub_res.get("nss_acc", [])
    nss_pair = [r for r in sub_res.get("nss_pair", []) if int(r.get("source_id", -1)) == host_id or int(r.get("source_id_secondary", -1)) == host_id]
    nss_mass = sub_res.get("nss_mass", [])
    exo_cands = sub_res.get("exo_cands", [])
    var_trans = sub_res.get("var_trans", [])
    var_eb = sub_res.get("var_eb", [])
    var_rot = sub_res.get("var_rot", [])

    # Evaluate NSS binary gate
    ruwe = _safe_float(host.get("ruwe"), 4)
    ipd_mp = _safe_float(host.get("ipd_frac_multi_peak"), 2)
    sb2_frac = _safe_float(host.get("fraction_double_lined"), 3)
    aen = _safe_float(host.get("astrometric_excess_noise"), 4)

    has_nss_orbit = len(nss_orb) > 0
    has_nss_acc = len(nss_acc) > 0
    has_nss_pair = len(nss_pair) > 0
    # Check if an NSS orbit is actually a planetary companion (m2 < 0.015 Msun or high exoplanet proba)
    nss_is_planet_like = False
    if nss_mass:
        m2_val = _safe_float(nss_mass[0].get("m2"))
        exo_p = _safe_float(nss_mass[0].get("exoplanet_candidate_hrd_proba"))
        if (m2_val is not None and m2_val < 0.015) or (exo_p is not None and exo_p >= 0.5):
            nss_is_planet_like = True

    close_resolved_pair = any((_safe_float(p.get("separation")) or 99.0) < 2.0 for p in nss_pair)
    if (has_nss_orbit and not nss_is_planet_like) or close_resolved_pair or (sb2_frac is not None and sb2_frac > 0.1):
        bin_gate = "fail"
    elif has_nss_acc or has_nss_pair or (ruwe is not None and ruwe >= 1.4) or (ipd_mp is not None and ipd_mp >= 5.0):
        bin_gate = "warn"
    else:
        bin_gate = "pass"

    # Evaluate Eclipsing Binary gate (target + nearby <60")
    eb_hits = []
    target_is_eb = False
    nearby_eb_period_match = False
    for eb in var_eb:
        sid = int(eb["source_id"])
        freq = _safe_float(eb.get("frequency"))
        p_eb = round(1.0 / freq, 6) if freq and freq > 0 else None
        is_tgt = sid == host_id
        sep = _safe_float(id_by_sid.get(sid, {}).get("sep_arcsec"), 2)
        gmag = _safe_float(id_by_sid.get(sid, {}).get("phot_g_mean_mag"), 2)
        pmatch = _period_matches(p_eb, period_days)
        if is_tgt:
            target_is_eb = True
        elif pmatch:
            nearby_eb_period_match = True
        eb_hits.append({
            "sourceId": str(sid),
            "isTarget": is_tgt,
            "sepArcsec": sep,
            "gmag": gmag,
            "periodDays": p_eb,
            "periodMatch": pmatch,
            "primaryDepthMag": _safe_float(eb.get("derived_primary_ecl_depth"), 4),
            "secondaryDepthMag": _safe_float(eb.get("derived_secondary_ecl_depth"), 4),
            "modelType": eb.get("model_type"),
            "globalRanking": _safe_float(eb.get("global_ranking"), 3),
        })

    if target_is_eb or nearby_eb_period_match:
        eb_gate = "fail"
    elif len(eb_hits) > 0:
        eb_gate = "warn"
    else:
        eb_gate = "pass"

    # Evaluate Gaia DR4 exoplanet candidates & transits
    exo_hits = []
    for ex in exo_cands:
        sid = int(ex["source_id"])
        exo_hits.append({
            "sourceId": str(sid),
            "isTarget": sid == host_id,
            "sepArcsec": _safe_float(id_by_sid.get(sid, {}).get("sep_arcsec"), 2),
            "candidateId": ex.get("gaia_candidate_id"),
            "confirmedId": ex.get("gaia_confirmed_id"),
            "knownSystem": ex.get("known_system"),
            "origin": ex.get("origin"),
            "solutionType": ex.get("solution_type"),
            "comments": ex.get("comments"),
        })

    tr_hits = []
    target_dr4_transit_match = False
    for tr in var_trans:
        sid = int(tr["source_id"])
        p_tr = _safe_float(tr.get("transit_period"), 6)
        pmatch = _period_matches(p_tr, period_days)
        if sid == host_id and pmatch:
            target_dr4_transit_match = True
        tr_hits.append({
            "sourceId": str(sid),
            "isTarget": sid == host_id,
            "sepArcsec": _safe_float(id_by_sid.get(sid, {}).get("sep_arcsec"), 2),
            "periodDays": p_tr,
            "periodMatch": pmatch,
            "depthMag": _safe_float(tr.get("transit_depth"), 5),
            "durationDays": _safe_float(tr.get("transit_duration"), 4),
            "numInTransit": tr.get("num_in_transit"),
        })

    if target_dr4_transit_match:
        novelty = "MATCHES_DR4_TRANSIT"
    elif any(e["isTarget"] for e in exo_hits):
        novelty = "HOST_IN_DR4_EXO_CATALOG"
    else:
        novelty = "NOVEL_IN_DR4"

    # Evaluate Rotation modulation
    rot_info = None
    rot_gate = "pass"
    if var_rot:
        p_rot = _safe_float(var_rot[0].get("best_rotation_period"), 4)
        pm = _period_matches(p_rot, period_days, tol=0.05)
        if pm:
            rot_gate = "warn"
        rot_info = {
            "periodDays": p_rot,
            "periodErrDays": _safe_float(var_rot[0].get("best_rotation_period_error"), 4),
            "fap": _safe_float(var_rot[0].get("best_rotation_period_fap"), 5),
            "periodMatch": pm,
        }

    overall = "fail" if "fail" in (bin_gate, eb_gate) else ("warn" if "warn" in (bin_gate, eb_gate, rot_gate) else "pass")

    out = {
        "release": "Gaia DR4",
        "status": "ok",
        "utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "sourceId": str(host_id),
        "sepArcsec": _safe_float(host.get("sep_arcsec"), 3),
        "gmag": _safe_float(host.get("phot_g_mean_mag"), 3),
        "bpRp": _safe_float(host.get("bp_rp"), 3),
        "parallaxMas": _safe_float(host.get("parallax"), 4),
        "parallaxErrMas": _safe_float(host.get("parallax_error"), 4),
        "distPc": round(1000.0 / float(host["parallax"]), 2) if host.get("parallax") and float(host["parallax"]) > 0 else None,
        "teffK": _safe_float(host.get("teff"), 1),
        "ruwe": ruwe,
        "ipdFracMultiPeak": ipd_mp,
        "ipdGofHarmAmp": _safe_float(host.get("ipd_gof_harmonic_amplitude"), 4),
        "astrometricExcessNoise": aen,
        "fractionDoubleLined": sb2_frac,
        "photVariableFlag": host.get("phot_variable_flag"),
        "photVariableBestClass": host.get("phot_variable_best_class"),
        "radialVelocityKms": _safe_float(host.get("radial_velocity"), 2),
        "radialVelocityErrKms": _safe_float(host.get("radial_velocity_error"), 2),
        "nearbySourceCount60": max(0, len(sources) - 1),
        "nss": {
            "twoBodyOrbits": [
                {
                    "solutionType": r.get("solution_type"),
                    "subtype": r.get("subtype"),
                    "periodDays": _safe_float(r.get("period"), 4),
                    "eccentricity": _safe_float(r.get("eccentricity"), 3),
                    "significance": _safe_float(r.get("significance"), 1),
                    "gLumRatio": _safe_float(r.get("g_luminosity_ratio"), 4),
                }
                for r in nss_orb
            ],
            "accelerations": [
                {
                    "solutionType": r.get("solution_type"),
                    "significance": _safe_float(r.get("significance"), 1),
                    "ruwe": _safe_float(r.get("ruwe"), 3),
                }
                for r in nss_acc
            ],
            "resolvedPairs": [
                {
                    "solutionType": r.get("solution_type"),
                    "secondaryId": str(r.get("source_id_secondary")),
                    "sepArcsec": _safe_float(r.get("separation"), 3),
                    "sepAu": _safe_float(r.get("separation_au"), 1),
                }
                for r in nss_pair
            ],
            "masses": [
                {
                    "m1Msun": _safe_float(r.get("m1"), 3),
                    "m2Msun": _safe_float(r.get("m2"), 4),
                    "fluxRatio": _safe_float(r.get("fluxratio"), 4),
                    "exoplanetProba": _safe_float(r.get("exoplanet_candidate_hrd_proba"), 3),
                }
                for r in nss_mass
            ],
            "anyBinaryFlag": has_nss_orbit or has_nss_acc or has_nss_pair,
            "isPlanetLike": nss_is_planet_like,
        },
        "eclipsingBinaries60": eb_hits,
        "exoplanetCandidates60": exo_hits,
        "planetaryTransits60": tr_hits,
        "rotation": rot_info,
        "noveltyStatus": novelty,
        "gates": {
            "binary": bin_gate,
            "eclipsingBinary": eb_gate,
            "rotation": rot_gate,
            "overall": overall,
        },
    }

    if cpath is not None:
        cpath.write_text(json.dumps(out, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description="Query ESA Gaia DR4 NSS, EB, rotation & transit tables.")
    ap.add_argument("--ra", type=float)
    ap.add_argument("--dec", type=float)
    ap.add_argument("--p", type=float, default=None)
    ap.add_argument("--tic", type=str, default=None)
    ap.add_argument("--radius", type=float, default=60.0)
    ap.add_argument("--cache-dir", type=str, default="")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--enrich-runs-dir", type=str, default="", help="Attach Gaia DR4 checks to all run_statval_* dirs.")
    args = ap.parse_args()

    cdir = Path(args.cache_dir) if args.cache_dir else None

    if args.enrich_runs_dir:
        rroot = Path(args.enrich_runs_dir)
        cache_dir = cdir or (rroot.parent / "gaia_dr4_cache")
        for rdir in sorted(rroot.glob("run_statval_*")):
            rl_p = rdir / "run-log.json"
            ev_p = rdir / "evidence.json"
            if not rl_p.exists():
                continue
            rl = json.loads(rl_p.read_text(encoding="utf-8"))
            # Look up RA/Dec from TIC via FITS or star block or astroquery fallback
            ra = rl.get("star", {}).get("raDeg")
            dec = rl.get("star", {}).get("decDeg")
            if ra is None or dec is None:
                from astroquery.mast import Catalogs
                df = Catalogs.query_object(f"TIC{rl['ticId']}", radius=0.003, catalog="TIC")
                ra, dec = float(df[0]["ra"]), float(df[0]["dec"])
                rl.setdefault("star", {})["raDeg"] = round(ra, 6)
                rl["star"]["decDeg"] = round(dec, 6)
            dr4 = query_dr4(ra, dec, rl.get("periodDays"), rl["ticId"], args.radius, cache_dir, args.force)
            rl["gaiaDr4"] = dr4
            rl_p.write_text(json.dumps(rl, indent=2, allow_nan=False) + "\n", encoding="utf-8")

            if ev_p.exists():
                ev = json.loads(ev_p.read_text(encoding="utf-8"))
                checks = [c for c in ev.get("vettingChecks", []) if not str(c.get("name", "")).startswith("gaia-dr4-")]
                if dr4.get("status") == "ok":
                    nss = dr4["nss"]
                    eb_n = len(dr4["eclipsingBinaries60"])
                    checks.append({
                        "name": "gaia-dr4-nss-binary",
                        "status": dr4["gates"]["binary"],
                        "summary": (
                            f"DR4 {dr4['sourceId']}: RUWE={dr4['ruwe']}, ipd_mp={dr4['ipdFracMultiPeak']}, "
                            f"SB2={dr4['fractionDoubleLined']}, NSS(orb={len(nss['twoBodyOrbits'])}, "
                            f"acc={len(nss['accelerations'])}, pair={len(nss['resolvedPairs'])})"
                        ),
                    })
                    checks.append({
                        "name": "gaia-dr4-eb-transit",
                        "status": dr4["gates"]["eclipsingBinary"],
                        "summary": f"EBs(<60\")={eb_n}, DR4_novelty={dr4['noveltyStatus']}, DR4_transits={len(dr4['planetaryTransits60'])}",
                    })
                ev["vettingChecks"] = checks
                ev_p.write_text(json.dumps(ev, indent=2, allow_nan=False) + "\n", encoding="utf-8")
            print(
                f"[GAIA-DR4] {rl.get('label', rl['ticId']):26s} | overall={dr4.get('gates',{}).get('overall')} "
                f"| RUWE={dr4.get('ruwe')} ipd_mp={dr4.get('ipdFracMultiPeak')} SB2={dr4.get('fractionDoubleLined')} "
                f"| NSS={dr4.get('nss',{}).get('anyBinaryFlag')} EBs60={len(dr4.get('eclipsingBinaries60',[]))} "
                f"| novelty={dr4.get('noveltyStatus')}"
            )
        return 0

    if args.ra is None or args.dec is None:
        ap.error("Provide either --enrich-runs-dir or --ra and --dec.")
    res = query_dr4(args.ra, args.dec, args.p, args.tic, args.radius, cdir, args.force)
    print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
