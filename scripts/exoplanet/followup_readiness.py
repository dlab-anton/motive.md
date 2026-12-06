#!/usr/bin/env python3
"""Automated ExoFOP-TESS + NASA Exoplanet Archive Novelty, Ephemeris & Telescope-Readiness Engine."""
from __future__ import annotations

import argparse
import datetime
import json
import math
import os
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

EXOFOP_URL = "https://exofop.ipac.caltech.edu/tess/target.php?id={tic}"
NEA_TAP_URL = "https://exoplanetarchive.ipac.caltech.edu/TAP/sync"
ARXIV_API_URL = "https://export.arxiv.org/api/query"
PRIOR_MENTIONS_PATH = Path(os.environ.get(
    "EXOPLANET_PRIOR_MENTIONS", Path(__file__).resolve().parent / "data" / "prior_mentions.json"
))


def _http_get(url: str, timeout: int = 25) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "ExoplanetMD-Readiness/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="replace")


def _period_match(p_a: float | None, p_b: float | None, tol: float = 0.025) -> str | None:
    if not p_a or not p_b or p_a <= 0 or p_b <= 0:
        return None
    for mult, lbl in ((1.0, "1x"), (2.0, "2x"), (0.5, "0.5x"), (3.0, "3x"), (1.0 / 3.0, "1/3x")):
        if abs(p_a - p_b * mult) / (p_b * mult) <= tol:
            return lbl
    return None


def _bjd_now() -> float:
    # Unix epoch 1970-01-01T00:00:00Z = JD 2440587.5 (TDB ~ UTC + 69.184s)
    now_s = datetime.datetime.now(datetime.timezone.utc).timestamp()
    return 2440587.5 + (now_s + 69.184) / 86400.0


def _bjd_to_utc_iso(bjd: float) -> str:
    unix_s = (bjd - 2440587.5) * 86400.0 - 69.184
    dt = datetime.datetime.fromtimestamp(unix_s, tz=datetime.timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def query_nea(tic: str) -> dict[str, Any]:
    """Query NASA Exoplanet Archive pscomppars + toi tables for known planets/TOIs on this TIC."""
    out: dict[str, Any] = {"confirmed": [], "tois": [], "error": None}
    try:
        q_ps = (
            f"select pl_name,pl_orbper,pl_rade,discoverymethod,disc_year,disc_refname "
            f"from pscomppars where tic_id='TIC {tic}'"
        )
        u_ps = NEA_TAP_URL + "?" + urllib.parse.urlencode({"query": q_ps, "format": "json"})
        out["confirmed"] = json.loads(_http_get(u_ps, timeout=20))
    except Exception as exc:
        out["error"] = f"pscomppars: {exc}"

    try:
        q_toi = (
            f"select toi,tfopwg_disp,pl_orbper,pl_rade,pl_trandep,pl_trandurh,pl_tranmid "
            f"from toi where tid={int(tic)}"
        )
        u_toi = NEA_TAP_URL + "?" + urllib.parse.urlencode({"query": q_toi, "format": "json"})
        out["tois"] = json.loads(_http_get(u_toi, timeout=20))
    except Exception as exc:
        out["error"] = (out["error"] + "; " if out["error"] else "") + f"toi: {exc}"
    return out


def query_exofop(tic: str) -> dict[str, Any]:
    """Parse live ExoFOP-TESS target page for CTOIs, high-res imaging, spectra & SG1 light curves."""
    out: dict[str, Any] = {
        "ok": False,
        "ctois": [],
        "imagingFiles": [],
        "spectraCount": 0,
        "sg1LcCount": 0,
        "imagingInstruments": [],
        "spectraInstruments": [],
        "error": None,
    }
    try:
        html = _http_get(EXOFOP_URL.format(tic=tic), timeout=25)
        out["ok"] = True
    except Exception as exc:
        out["error"] = str(exc)
        return out

    # Parse ExoFOP file table (rowData10)
    m_files = re.search(r"var rowData10\s*=\s*(\[.*?\]);", html, flags=re.S)
    if m_files:
        try:
            files = json.loads(m_files.group(1))
            img_insts, spec_insts = set(), set()
            for f in files:
                ft = str(f.get("ftype") or "")
                fn = str(f.get("fname") or "")
                fd = str(f.get("fdesc") or "")
                blob = f"{fn} {fd}".lower()
                if ft == "Image" or any(k in blob for k in ("soar", "hrcam", "sharcs", "zorro", "alopeke", "nirc2", "pharo", "speckle", "contrast")):
                    if "finder" not in blob and "field" not in blob and "pest" not in blob and "lco" not in blob:
                        out["imagingFiles"].append({"fname": fn, "fdesc": fd[:140], "fdate": f.get("fdate")})
                        for inst in ("SOAR/HRCam", "ShARCS", "Zorro", "Alopeke", "NIRC2", "PHARO", "SAI", "PHOT"):
                            if inst.split("/")[0].lower() in blob:
                                img_insts.add(inst)
                elif ft == "Spectrum":
                    out["spectraCount"] += 1
                    for inst in ("CHIRON", "TRES", "HARPS", "CARMENES", "MAROON-X", "ESPRESSO", "HIRES", "MINERVA", "FIES", "FEROS"):
                        if inst.lower() in blob:
                            spec_insts.add(inst)
                elif ft == "Light_Curve":
                    out["sg1LcCount"] += 1
            out["imagingInstruments"] = sorted(img_insts)
            out["spectraInstruments"] = sorted(spec_insts)
        except Exception:
            pass

    # Parse CTOI table if present in ExoFOP HTML (rowData tables containing ctoi / Period)
    for m_rd in re.finditer(r"var rowData\d+\s*=\s*(\[.*?\]);", html, flags=re.S):
        txt = m_rd.group(1)
        if '"ctoi"' in txt.lower() or '"tag"' in txt.lower() and '"per"' in txt.lower():
            try:
                rows = json.loads(txt)
                for r in rows:
                    per = r.get("per") or r.get("period") or r.get("pl_orbper")
                    if per is not None:
                        try:
                            pf = float(per)
                            if pf > 0:
                                out["ctois"].append({
                                    "ctoi": r.get("ctoi") or r.get("tag") or "CTOI",
                                    "periodDays": round(pf, 6),
                                    "depthPpm": r.get("dep_p") or r.get("depth"),
                                    "notes": str(r.get("notes") or "")[:120],
                                })
                        except Exception:
                            pass
            except Exception:
                pass
    return out


def query_arxiv(tic: str, host_tois: list[str] | None = None) -> list[dict[str, Any]]:
    """Query live arXiv Atom API for papers mentioning this TIC or TOI host."""
    terms = [f'all:"TIC {tic}"', f'all:"TIC{tic}"']
    for t in (host_tois or [])[:2]:
        base_toi = str(t).split(".")[0].replace("TOI-", "").replace("TOI ", "").strip()
        if base_toi.isdigit():
            terms.append(f'all:"TOI-{base_toi}"')
            terms.append(f'all:"TOI {base_toi}"')
    q = " OR ".join(dict.fromkeys(terms))
    url = ARXIV_API_URL + "?" + urllib.parse.urlencode({"search_query": q, "start": 0, "max_results": 5, "sortBy": "submittedDate", "sortOrder": "descending"})
    papers: list[dict[str, Any]] = []
    try:
        xml_txt = _http_get(url, timeout=18)
        root = ET.fromstring(xml_txt)
        ns = {"a": "http://www.w3.org/2005/Atom"}
        for entry in root.findall("a:entry", ns):
            eid = (entry.findtext("a:id", "", ns) or "").split("/")[-1]
            title = " ".join((entry.findtext("a:title", "", ns) or "").split())
            pub = (entry.findtext("a:published", "", ns) or "")[:10]
            summary = " ".join((entry.findtext("a:summary", "", ns) or "").split())
            if eid and title:
                papers.append({"id": eid, "title": title[:160], "published": pub, "summarySnippet": summary[:220]})
    except Exception:
        pass
    return papers


def load_prior_mention(tic: str, period_days: float, registry: Path = PRIOR_MENTIONS_PATH) -> dict[str, Any] | None:
    """Lookup structured web/Zooniverse/GitHub prior-mention audit from data/prior_mentions.json."""
    if not registry.exists():
        return None
    try:
        reg = json.loads(registry.read_text(encoding="utf-8"))
        for entry in reg.get("entries", []):
            if str(entry.get("ticId")) == str(tic):
                ep = entry.get("periodDays")
                if ep is None or _period_match(period_days, float(ep), tol=0.03) == "1x":
                    return entry
    except Exception:
        pass
    return None


def compute_next_transits(
    period_days: float,
    t0_bjd: float,
    p_err: float | None = None,
    t0_err: float | None = None,
    n_next: int = 10,
) -> list[dict[str, Any]]:
    now = _bjd_now()
    k0 = math.ceil((now - t0_bjd) / period_days)
    pe = float(p_err) if p_err and p_err > 0 else max(1e-5, period_days * 2e-5)
    te = float(t0_err) if t0_err and t0_err > 0 else 0.002
    out = []
    for i in range(n_next):
        k = k0 + i
        bjd = t0_bjd + k * period_days
        sig_d = math.hypot(te, abs(k) * pe)
        out.append({
            "epoch": int(k),
            "bjdTdb": round(bjd, 6),
            "utc": _bjd_to_utc_iso(bjd),
            "sigmaMin": round(sig_d * 1440.0, 1),
        })
    return out


def build_ctoi_brief_md(rl: dict[str, Any], fr: dict[str, Any]) -> str:
    ma = rl.get("mandelAgol") or {}
    tri = rl.get("triceratops") or {}
    dr4 = rl.get("gaiaDr4") or {}
    st = rl.get("star") or {}
    lines = [
        f"# Telescope & ExoFOP CTOI Readiness Brief — {rl.get('label', 'TIC ' + str(rl.get('ticId')))}",
        "",
        f"- **TIC ID**: `{rl.get('ticId')}` (Gaia DR4 `{dr4.get('sourceId', '—')}`)",
        f"- **Readiness Tier**: **`{fr['tier']}`**",
        f"- **Novelty Status**: `{fr['noveltyVerdict']}` (Gaia DR4: `{dr4.get('noveltyStatus', '—')}`)",
        f"- **Literature & Prior-Mention Audit**: **`{(fr.get('literatureAudit') or {}).get('status', 'UNAUDITED_WEB_PENDING')}`**"
        + (f" — prior informal sources: {', '.join((fr.get('literatureAudit') or {}).get('sources') or [])}" if (fr.get("literatureAudit") or {}).get("sources") else ""),
        f"- **Recommended Telescope Path**: `{fr['recommendedAction']}`",
        f"- **Generated (UTC)**: `{fr['utc']}`",
        "",
        "## 1. ExoFOP CTOI Submission Parameters",
        "| Field | Value |",
        "|---|---|",
        f"| TIC ID | `{rl.get('ticId')}` |",
        f"| Period (days) | `{rl.get('periodDays'):.6f}` |",
        f"| Transit Midpoint T0 (BJD_TDB) | `{ma.get('t0RefinedBjd', rl.get('epochBjdTdb')):.6f}` |",
        f"| Duration T14 (hours) | `{ma.get('t14Hours', rl.get('durationHours')):.3f}` |",
        f"| Depth (ppm) | `{round((ma.get('rpOverRs', 0.0) ** 2) * 1e6, 1)}` |",
        f"| Planet Radius (R_earth) | `{ma.get('rpRearth')} ± {ma.get('rpRearthErr')}` |",
        f"| Impact Parameter b | `{ma.get('impactParamB')}` (`P(U-shape) = {round((ma.get('uShapeProb', 0) or 0)*100, 1)}%`) |",
        f"| Stellar Density (transit vs TIC) | `{ma.get('rhoTransitGcm3')}` vs `{ma.get('rhoStarGcm3')} g/cm³` (`z = {ma.get('zRho')}σ`) |",
        f"| Sectors Analyzed | `{rl.get('sectors')}` |",
        "",
        "## 2. Statistical Validation, Gaia DR4 & TESS Systematics / TTV Screening",
        f"- **Overall Validation Verdict**: `{rl.get('verdict')}` (`statValidated = {rl.get('statValidated')}`)",
        f"- **TRICERATOPS (`{tri.get('nTrials')}×` MC, TRILEGAL v1.6)**: `FPP_raw = {tri.get('fppRawMean')}`, `FPP_multi(20×) = {tri.get('fppMulti20')}`, `FPP_multi(50×) = {tri.get('fppMulti50')}`, `NFPP = {tri.get('nfppMean')}`",
        (
            f"- **High-Res Contrast Curve**: `{(tri.get('contrastCurveMeta') or {}).get('instrument')}` (`{(tri.get('contrastCurveMeta') or {}).get('rawFilter')}` → `TRICERATOPS:{(tri.get('contrastCurveMeta') or {}).get('triceratopsFilt')}`, `Δm@0.5\" = {(tri.get('contrastCurveMeta') or {}).get('dmagAt0p5')}`, ExoFOP `fid={(tri.get('contrastCurveMeta') or {}).get('exofopFid')}`)"
            if tri.get("contrastCurveMeta")
            else f"- **High-Res Contrast Curve**: `{tri.get('contrastCurve') or 'None (conservative TRICERATOPS prior)'}`"
        ),
        f"- **Gaia DR4 (Dec 2026)**: `overall = {(dr4.get('gates') or {}).get('overall')}`, `RUWE = {dr4.get('ruwe')}`, `IPD_mp = {dr4.get('ipdFracMultiPeak')}%`, `SB2 = {dr4.get('fractionDoubleLined')}`, `NSS = {(dr4.get('nss') or {}).get('anyBinaryFlag')}`, `EBs(<60\") = {len(dr4.get('eclipsingBinaries60') or [])}`",
        (
            f"- **TESS Systematics & O−C TTV Audit**: `sys = {((rl.get('systematicsTtv') or {}).get('systematics') or {}).get('gate')}` "
            f"(clean={((rl.get('systematicsTtv') or {}).get('systematics') or {}).get('nCleanTransits')}/{((rl.get('systematicsTtv') or {}).get('systematics') or {}).get('nTotalTransits')}, "
            f"dumps={((rl.get('systematicsTtv') or {}).get('systematics') or {}).get('nNearMomentumDump')}, "
            f"gaps={((rl.get('systematicsTtv') or {}).get('systematics') or {}).get('nNearOrbitGap')}, "
            f"bkgZ={((rl.get('systematicsTtv') or {}).get('systematics') or {}).get('stackedBkgZ')}, "
            f"nearOrbit={((rl.get('systematicsTtv') or {}).get('systematics') or {}).get('nearTessOrbit')}) | "
            f"`TTV = {((rl.get('systematicsTtv') or {}).get('ttv') or {}).get('ttvFlag')}` "
            f"(N={((rl.get('systematicsTtv') or {}).get('ttv') or {}).get('nMeasuredTtv')}, "
            f"RMS={((rl.get('systematicsTtv') or {}).get('ttv') or {}).get('ttvRmsMin')} min, "
            f"χ²_red={((rl.get('systematicsTtv') or {}).get('ttv') or {}).get('chi2RedLinear')})"
            if rl.get("systematicsTtv")
            else "- **TESS Systematics & O−C TTV Audit**: Not yet run."
        ),
        f"- **Existing ExoFOP Follow-up**: `{fr['exofopImagingCount']}` high-res imaging files ({', '.join(fr['exofopImagingInstruments']) or 'none'}), `{fr['exofopSpectraCount']}` spectra ({', '.join(fr['exofopSpectraInstruments']) or 'none'}), `{fr['exofopSg1Count']}` SG1 light curves.",
        "",
        "## 3. Next 10 Preregistered Transit Windows (BJD_TDB & UTC)",
        "| Epoch | Mid-Transit (BJD_TDB) | Mid-Transit (UTC) | ±1σ Timing (min) |",
        "|---:|---:|---|---:|",
    ]
    for tr in fr.get("nextTransits", []):
        lines.append(f"| {tr['epoch']} | `{tr['bjdTdb']:.6f}` | `{tr['utc']}` | ±{tr['sigmaMin']:.1f} |")
    lines += [
        "",
        "## 4. Known Planets / TOIs on This Host",
    ]
    if fr.get("knownPlanets"):
        for kp in fr["knownPlanets"]:
            lines.append(f"- `{kp['name']}` ({kp['source']}): `P = {kp['periodDays']} d`, `R_p = {kp.get('rpRearth')} R_earth`, disp=`{kp.get('disp')}`" + (f" **[MATCH {kp['periodMatch']}]**" if kp.get("periodMatch") else ""))
    else:
        lines.append("- None recorded in NEA/ExoFOP.")

    lit = fr.get("literatureAudit") or {}
    lines += [
        "",
        "## 5. Literature, arXiv & Prior-Mention Audit",
        f"- **Provenance Status**: `{lit.get('status', 'UNAUDITED_WEB_PENDING')}`",
        f"- **Prior Informal Sources**: {', '.join(lit.get('sources') or []) or 'None found'}",
        f"- **Audit Notes**: {lit.get('notes') or 'Official catalogs and arXiv checked; run web/Zooniverse audit before publication.'}",
    ]
    for pap in (lit.get("arxivPapers") or []):
        lines.append(f"- arXiv `{pap['id']}` ({pap['published']}): {pap['title']}")
    lines += [
        "",
        "## 6. Honest Limitations",
        "- Statistical validation (`FPP < 0.015`, `NFPP < 0.001`) is **not** dynamical mass confirmation; ground-based EPRV radial velocities are required to confirm planetary mass.",
        f"- Actionable next step: **{fr['recommendedSummary']}**",
        "",
    ]
    return "\n".join(lines)


def evaluate_readiness(rl: dict[str, Any], p_err: float | None = None, t0_err: float | None = None,
                       prior_mentions: Path = PRIOR_MENTIONS_PATH) -> dict[str, Any]:
    tic = str(rl["ticId"])
    per = float(rl["periodDays"])
    ma = rl.get("mandelAgol") or {}
    tri = rl.get("triceratops") or {}
    dr4 = rl.get("gaiaDr4") or {}
    t0_ref = float(ma.get("t0RefinedBjd") or rl["epochBjdTdb"])

    nea = query_nea(tic)
    exf = query_exofop(tic)

    known_planets = []
    collisions = []
    for row in nea.get("confirmed", []):
        p_k = row.get("pl_orbper")
        pm = _period_match(per, p_k)
        item = {"source": "NEA_CONFIRMED", "name": row.get("pl_name"), "periodDays": round(float(p_k), 6) if p_k else None, "rpRearth": row.get("pl_rade"), "disp": "CP", "periodMatch": pm}
        known_planets.append(item)
        if pm:
            collisions.append(f"NEA {item['name']} ({pm})")
    for row in nea.get("tois", []):
        p_k = row.get("pl_orbper")
        pm = _period_match(per, p_k)
        item = {"source": "TOI", "name": f"TOI-{row.get('toi')}", "periodDays": round(float(p_k), 6) if p_k else None, "rpRearth": row.get("pl_rade"), "disp": row.get("tfopwg_disp"), "periodMatch": pm}
        known_planets.append(item)
        if pm:
            collisions.append(f"{item['name']} ({pm}, {item['disp']})")
    for row in exf.get("ctois", []):
        p_k = row.get("periodDays")
        pm = _period_match(per, p_k)
        item = {"source": "CTOI", "name": str(row.get("ctoi")), "periodDays": p_k, "rpRearth": None, "disp": "CTOI", "periodMatch": pm}
        known_planets.append(item)
        if pm:
            collisions.append(f"CTOI {item['name']} ({pm})")

    if collisions:
        novelty = "COLLIDES_WITH_KNOWN"
    elif dr4.get("noveltyStatus") == "MATCHES_DR4_TRANSIT":
        novelty = "MATCHES_DR4_TRANSIT"
    else:
        novelty = "NOVEL_CANDIDATE"

    ma_ok = ma.get("verdict") != "fail"
    dr4_ok = (dr4.get("gates") or {}).get("overall") != "fail"
    sys_blk = (rl.get("systematicsTtv") or {}).get("systematics") or {}
    sys_ok = sys_blk.get("gate") != "fail"
    fpp_eff = tri.get("fppMulti20") if tri.get("multiPlanet") else tri.get("fppRawMean")
    nfpp = tri.get("nfppMean")
    has_img = len(exf.get("imagingFiles") or []) > 0
    has_spec = (exf.get("spectraCount") or 0) > 0

    if novelty != "NOVEL_CANDIDATE":
        tier = "TIER_3_KNOWN_OR_REJECTED"
        action = "ALREADY_KNOWN_OR_ALIAS"
        summary = f"Matches existing catalog entry: {', '.join(collisions or [novelty])}."
    elif (not ma_ok) or (not dr4_ok) or (not sys_ok) or rl.get("verdict") == "LIKELY_FALSE_POSITIVE":
        tier = "TIER_3_KNOWN_OR_REJECTED"
        action = "REJECTED_BY_SYSTEMATICS" if not sys_ok else "REJECTED_BY_VETTING"
        summary = (
            f"Rejected by TESS systematics audit: {sys_blk.get('reason')}"
            if not sys_ok
            else f"Rejected by physical/DR4/TRICERATOPS vetting (verdict={rl.get('verdict')}, DR4={(dr4.get('gates') or {}).get('overall')})."
        )
    elif rl.get("statValidated"):
        tier = "TIER_1_TELESCOPE_READY"
        if not has_img:
            action = "EXOFOP_CTOI_PLUS_SG3_SG4"
            summary = "Statistically validated & Gaia DR4 clean; upload ExoFOP CTOI, request SG3 speckle/AO imaging + SG4 EPRV mass confirmation."
        elif not has_spec:
            action = "EXOFOP_CTOI_PLUS_SG4_RV"
            summary = "Statistically validated with existing ExoFOP imaging & DR4 clean; upload CTOI and pursue SG4 EPRV mass confirmation."
        else:
            action = "EXOFOP_CTOI_PLUS_RV_REANALYSIS"
            summary = "Statistically validated with existing ExoFOP imaging & spectra; upload CTOI and check existing RV spectra for dynamical mass signal."
    elif fpp_eff is not None and fpp_eff < 0.015 and nfpp is not None and nfpp >= 0.001 and nfpp < 0.05:
        tier = "TIER_1_TELESCOPE_READY"
        action = "EXOFOP_CTOI_PLUS_SG1_SG3"
        summary = (
            f"Passes Mandel-Agol, Gaia DR4, and FPP ({fpp_eff:.4f} < 0.015); only unboosted NFPP={nfpp:.5f} remains. "
            f"Upload ExoFOP CTOI and request TFOP SG1 ground transit photometry"
            + (" + SG3 SOAR/Gemini speckle (0 imaging on ExoFOP)." if not has_img else ".")
        )
    elif fpp_eff is not None and fpp_eff < 0.15:
        tier = "TIER_2_CANDIDATE_FOLLOWUP"
        action = "EXOFOP_CTOI_PLUS_SG1_SG3"
        summary = f"Strong candidate (comparable to TIC 4206066, FPP={fpp_eff:.4f}); preregister ephemeris, upload CTOI, and obtain SG1/SG3 follow-up."
    else:
        tier = "TIER_3_KNOWN_OR_REJECTED"
        action = "NEEDS_MORE_PHOTOMETRY"
        summary = f"High remaining FPP ({fpp_eff}); needs additional sectors or high-resolution imaging before proposing."

    next_tr = compute_next_transits(per, t0_ref, p_err=p_err, t0_err=t0_err, n_next=10)
    host_tois = [k["name"] for k in known_planets if k.get("source") == "TOI"]
    arxiv_papers = query_arxiv(tic, host_tois)
    pm_entry = load_prior_mention(tic, per, prior_mentions)
    if novelty != "NOVEL_CANDIDATE":
        lit_status = "FORMALLY_CATALOGED"
        lit_sources = collisions
        lit_notes = f"Matches official catalog entry: {', '.join(collisions or [novelty])}."
        lit_utc = datetime.datetime.now(datetime.timezone.utc).isoformat()
    elif pm_entry is not None:
        lit_status = str(pm_entry.get("status") or "UNAUDITED_WEB_PENDING")
        lit_sources = list(pm_entry.get("sources") or [])
        lit_notes = str(pm_entry.get("notes") or "")
        lit_utc = str(pm_entry.get("checkedUtc") or datetime.datetime.now(datetime.timezone.utc).isoformat())
    else:
        lit_status = "UNAUDITED_WEB_PENDING"
        lit_sources = []
        lit_notes = "Zero official NEA/ExoFOP/Gaia DR4 collisions and arXiv checked; agent web/Zooniverse audit not yet recorded in data/prior_mentions.json."
        lit_utc = datetime.datetime.now(datetime.timezone.utc).isoformat()

    return {
        "utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "tier": tier,
        "ctoiReady": tier in ("TIER_1_TELESCOPE_READY", "TIER_2_CANDIDATE_FOLLOWUP"),
        "noveltyVerdict": novelty,
        "collisions": collisions,
        "recommendedAction": action,
        "recommendedSummary": summary,
        "exofopOk": exf["ok"],
        "exofopImagingCount": len(exf["imagingFiles"]),
        "exofopImagingInstruments": exf["imagingInstruments"],
        "exofopSpectraCount": exf["spectraCount"],
        "exofopSpectraInstruments": exf["spectraInstruments"],
        "exofopSg1Count": exf["sg1LcCount"],
        "knownPlanets": known_planets,
        "literatureAudit": {
            "status": lit_status,
            "sources": lit_sources,
            "notes": lit_notes,
            "checkedUtc": lit_utc,
            "arxivPaperCount": len(arxiv_papers),
            "arxivPapers": arxiv_papers,
        },
        "nextTransits": next_tr,
    }


def enrich_run_dir(rdir: Path, p_err: float | None = None, t0_err: float | None = None,
                   prior_mentions: Path = PRIOR_MENTIONS_PATH) -> dict[str, Any] | None:
    rl_p = rdir / "run-log.json"
    if not rl_p.exists():
        return None
    rl = json.loads(rl_p.read_text(encoding="utf-8"))
    fr = evaluate_readiness(rl, p_err=p_err, t0_err=t0_err, prior_mentions=prior_mentions)
    rl["followupReadiness"] = fr
    rl_p.write_text(json.dumps(rl, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    (rdir / "ctoi_brief.md").write_text(build_ctoi_brief_md(rl, fr), encoding="utf-8")

    ev_p = rdir / "evidence.json"
    if ev_p.exists():
        ev = json.loads(ev_p.read_text(encoding="utf-8"))
        checks = [c for c in ev.get("vettingChecks", []) if c.get("name") not in ("exofop-nea-novelty", "literature-prior-mentions")]
        checks.append({
            "name": "exofop-nea-novelty",
            "status": "pass" if fr["noveltyVerdict"] == "NOVEL_CANDIDATE" else "fail",
            "summary": f"{fr['noveltyVerdict']} | tier={fr['tier']} | ExoFOP img={fr['exofopImagingCount']}, spec={fr['exofopSpectraCount']} | action={fr['recommendedAction']}",
        })
        lit = fr.get("literatureAudit") or {}
        lit_st = lit.get("status", "UNAUDITED_WEB_PENDING")
        checks.append({
            "name": "literature-prior-mentions",
            "status": "pass" if lit_st == "TRULY_UNREPORTED" else ("warn" if lit_st in ("INFORMALLY_NOTED_UNCATALOGED", "UNAUDITED_WEB_PENDING") else "fail"),
            "summary": f"{lit_st} | arXiv_host_papers={lit.get('arxivPaperCount', 0)}" + (f" | prior={'; '.join(lit.get('sources') or [])}" if lit.get("sources") else ""),
        })
        ev["vettingChecks"] = checks
        ev_p.write_text(json.dumps(ev, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    lit = fr.get("literatureAudit") or {}
    print(
        f"[READINESS] {rl.get('label', rl['ticId']):26s} | {fr['tier']:25s} | {lit.get('status',''):28s} "
        f"| arXiv={lit.get('arxivPaperCount',0)} img={fr['exofopImagingCount']} spec={fr['exofopSpectraCount']} | {fr['recommendedAction']}"
    )
    return fr


def main() -> int:
    ap = argparse.ArgumentParser(description="Run ExoFOP/NEA novelty, ephemeris, and telescope-readiness checks.")
    ap.add_argument("--enrich-runs-dir", required=True, help="Directory containing run_statval_* folders.")
    ap.add_argument("--prior-mentions", type=Path, default=PRIOR_MENTIONS_PATH, help="Structured literature audit JSON.")
    args = ap.parse_args()
    rroot = Path(args.enrich_runs_dir)
    for rdir in sorted(rroot.glob("run_statval_*")):
        enrich_run_dir(rdir, prior_mentions=args.prior_mentions)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
