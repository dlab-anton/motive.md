#!/usr/bin/env python3
"""Stage-3 Automated Candidate Graduation Pipeline.

Automatically discovers all deep-vetted CANDIDATE runs in ASTRO_WORK (merging matching
FFI holdout FITS/sectors when present) and runs the complete post-vetting suite:
  1. Auto-download real ExoFOP speckle/AO contrast curves (exofop_contrast.py)
  2. Limb-darkened Mandel-Agol MCMC + TRICERATOPS FPP/NFPP (tess_stat_validate_v1.py)
  3. Live ESA Gaia DR4 NSS, <60" EB, rotation & transit screen (gaia_dr4_vet.py)
  4. TESS SAP_BKG / momentum-dump / orbit systematics + O-C TTV audit (sys_ttv_audit.py)
  5. Live ExoFOP + NASA Exoplanet Archive + arXiv / prior-mention readiness & CTOI brief (followup_readiness.py)
  6. Publication-grade 4-panel vetting figure PNG + PDF (make_vetting_figure.py)
  7. Optional replay bundle repack (pack_replays.py --reuse-existing)
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

from exofop_contrast import fetch_exofop_contrast_curve

DEFAULT_ASTRO_WORK = Path(os.environ.get("EXOPLANET_ASTRO_WORK", "astro-work"))
DEFAULT_STAT_VAL_ROOT = Path(os.environ.get("EXOPLANET_STAT_ROOT", "stat-val"))


def _extract_flag(cmd: str, flag: str, default: float = 0.0) -> float:
    m = re.search(rf"{re.escape(flag)}\s+([0-9eE.+\-]+)", cmd or "")
    return float(m.group(1)) if m else default


def discover_candidates(astro_work: Path, min_snr: float = 8.0) -> list[dict[str, Any]]:
    """Scan ASTRO_WORK for deep-vetted CANDIDATE runs and merge matching FFI holdout FITS/sectors."""
    holdouts_by_tic: dict[str, dict[str, Any]] = {}
    for hp in sorted(astro_work.glob("run_holdout_*/run-log.json")):
        try:
            hrl = json.loads(hp.read_text(encoding="utf-8"))
            tic = str(hrl.get("tic") or "").strip()
            if tic and (hp.parent / "fits").exists():
                hsecs = [int(s) for s in (hrl.get("holdoutSecs") or [])]
                holdouts_by_tic[tic] = {"fitsDir": hp.parent / "fits", "sectors": hsecs, "runDir": hp.parent}
        except Exception:
            continue

    cands: dict[str, dict[str, Any]] = {}
    for vp in sorted(astro_work.glob("run_vet_*/run-log.json")):
        try:
            rl = json.loads(vp.read_text(encoding="utf-8"))
        except Exception:
            continue
        cls = str(rl.get("cls") or rl.get("classification") or "").upper()
        if cls != "CANDIDATE":
            continue
        tic = str(rl.get("tic") or "").strip()
        fit = rl.get("fit") or {}
        pdc = rl.get("pdc") or {}
        snr = float(pdc.get("snr") or 0.0)
        if not tic or not fit.get("periodDays") or snr < min_snr:
            continue
        cmd = str(rl.get("cmd") or "")
        dur_h = _extract_flag(cmd, "--dur-h", 2.0)
        kp = _extract_flag(cmd, "--known-p", 0.0)
        kt0 = _extract_flag(cmd, "--known-t0", 0.0)
        secs = [int(s) for s in (rl.get("sectors") or [])]
        fdirs = [vp.parent / "fits"]
        if tic in holdouts_by_tic:
            ho = holdouts_by_tic[tic]
            secs = sorted(set(secs) | set(ho["sectors"]))
            fdirs.append(ho["fitsDir"])

        tag_m = re.match(r"run_vet_(.+?)(?:_v\d+|_p[\dd]+)?_e\d+$", vp.parent.name)
        tag = tag_m.group(1) if tag_m else f"tic{tic}"
        cands[tic] = {
            "tic": tic,
            "tag": tag,
            "label": f"{tag.upper().replace('_', ' ')} ({fit['periodDays']:.2f}d)",
            "periodDays": float(fit["periodDays"]),
            "periodErr": fit.get("periodUncertaintyDays"),
            "t0": float(fit["epochBjdTdb"]),
            "t0Err": fit.get("epochUncertaintyDays"),
            "durH": dur_h,
            "knownP": kp,
            "knownT0": kt0,
            "multiPlanet": kp > 0.0,
            "sectors": secs,
            "fitsDirs": fdirs,
            "snr": snr,
            "depthPpm": float(pdc.get("dep") or 0.0),
            "sourceRun": vp.parent.name,
        }
    return sorted(cands.values(), key=lambda c: -c["snr"])


def existing_statval_map(runs_dir: Path) -> dict[str, Path]:
    """Return {ticId: existing_run_dir} so --force re-runs reuse the existing run_statval_* dir."""
    done: dict[str, Path] = {}
    if not runs_dir.exists():
        return done
    for p in sorted(runs_dir.glob("run_statval_*/run-log.json")):
        try:
            rl = json.loads(p.read_text(encoding="utf-8"))
            if rl.get("ticId") and rl.get("mandelAgol") and rl.get("triceratops"):
                done[str(rl["ticId"])] = p.parent
        except Exception:
            continue
    return done


def run_one_candidate(
    cand: dict[str, Any],
    py: str,
    scripts_dir: Path,
    stat_root: Path,
    n_trials: int,
    n_draws: int,
    use_contrast: bool = True,
    existing_dir: Path | None = None,
) -> tuple[str, int, str]:
    out_dir = existing_dir if existing_dir is not None else (stat_root / "runs" / f"run_statval_{cand['tag']}")

    # Step 1: Auto-fetch real ExoFOP speckle/AO contrast curve when available
    contrast_meta = None
    contrast_csv = None
    contrast_filt = "TESS"
    if use_contrast:
        try:
            cres = fetch_exofop_contrast_curve(cand["tic"], cache_dir=stat_root / "contrast_cache")
            if cres.get("hasTabularContrastCurve") and cres.get("bestCurveCsv"):
                contrast_csv = cres["bestCurveCsv"]
                contrast_meta = cres["bestCurve"]
                contrast_filt = contrast_meta["triceratopsFilt"]
        except Exception:
            pass

    cmd = [
        py, "-u", str(scripts_dir / "tess_stat_validate_v1.py"),
        "--tic", cand["tic"],
        "--label", cand["label"],
        "--sectors", ",".join(str(s) for s in cand["sectors"]),
        "--fits-dir", ",".join(str(p) for p in cand["fitsDirs"]),
        "--p", str(cand["periodDays"]),
        "--t0", str(cand["t0"]),
        "--dur-h", str(cand["durH"]),
        "--known-p", str(cand["knownP"]),
        "--known-t0", str(cand["knownT0"]),
        "--trilegal-cache-dir", str(stat_root / "trilegal_cache"),
        "--n-trials", str(n_trials),
        "--n-draws", str(n_draws),
        "--out", str(out_dir),
    ]
    if cand["multiPlanet"]:
        cmd.append("--multi-planet")
    if contrast_csv:
        cmd += ["--contrast-curve", contrast_csv, "--contrast-filt", contrast_filt]

    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode == 0 and contrast_meta is not None:
        rl_p = out_dir / "run-log.json"
        if rl_p.exists():
            try:
                rl = json.loads(rl_p.read_text(encoding="utf-8"))
                rl.setdefault("triceratops", {})["contrastCurveMeta"] = contrast_meta
                rl_p.write_text(json.dumps(rl, indent=2), encoding="utf-8")
            except Exception:
                pass
    tail = (proc.stdout + "\n" + proc.stderr).strip().splitlines()[-1] if (proc.stdout or proc.stderr) else ""
    if contrast_meta:
        tail = f"[CC:{contrast_meta['instrument']} {contrast_meta['rawFilter']}->{contrast_filt}] {tail}"
    return cand["tic"], proc.returncode, tail


def main() -> int:
    ap = argparse.ArgumentParser(description="Auto-graduate deep-vetted CANDIDATE runs through full Stage-3/4 suite.")
    ap.add_argument("--astro-work", type=Path, default=DEFAULT_ASTRO_WORK)
    ap.add_argument("--stat-root", type=Path, default=DEFAULT_STAT_VAL_ROOT)
    ap.add_argument("--out-root", type=Path, help="Replay data directory, default: STAT_ROOT/replay-data.")
    ap.add_argument("--python", default=sys.executable)
    ap.add_argument("--tics", default="", help="Optional comma-separated subset of TIC IDs to graduate.")
    ap.add_argument("--min-snr", type=float, default=8.0)
    ap.add_argument("--n-trials", type=int, default=10)
    ap.add_argument("--n-draws", type=int, default=250000)
    ap.add_argument("--workers", type=int, default=3)
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--no-contrast", action="store_true", help="Disable auto-downloading ExoFOP contrast curves.")
    ap.add_argument("--skip-figures", action="store_true")
    ap.add_argument("--skip-pack", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    scripts_dir = Path(__file__).resolve().parent
    astro_work = args.astro_work
    if not astro_work.is_dir():
        ap.error(f"Astro work directory does not exist: {astro_work}")
    stat_root = args.stat_root
    runs_dir = stat_root / "runs"
    out_root = args.out_root or stat_root / "replay-data"

    all_cands = discover_candidates(astro_work, min_snr=args.min_snr)
    existing_map = existing_statval_map(runs_dir)
    already = set() if args.force else set(existing_map.keys())
    wanted_tics = {t.strip() for t in args.tics.split(",") if t.strip()} if args.tics else None

    queue = [
        c for c in all_cands
        if (wanted_tics is None or c["tic"] in wanted_tics) and c["tic"] not in already
    ]
    print(f"[AUTO-GRAD] Found {len(all_cands)} CANDIDATE runs ({len(existing_map)} already validated, {len(queue)} queued).")
    for c in queue:
        tgt_dir = existing_map.get(c["tic"], runs_dir / f"run_statval_{c['tag']}").name
        print(f"  QUEUE TIC {c['tic']:10s} -> {tgt_dir:26s} P={c['periodDays']:.5f}d SNR={c['snr']:.2f} S={c['sectors']} multi={c['multiPlanet']}")
    if args.dry_run:
        return 0
    runs_dir.mkdir(parents=True, exist_ok=True)

    if queue:
        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as ex:
            futs = [
                ex.submit(
                    run_one_candidate,
                    c,
                    args.python,
                    scripts_dir,
                    stat_root,
                    args.n_trials,
                    args.n_draws,
                    not args.no_contrast,
                    existing_map.get(c["tic"]),
                )
                for c in queue
            ]
            for fut in concurrent.futures.as_completed(futs):
                tic, rc, tail = fut.result()
                print(f"[STAT-DONE] TIC {tic} rc={rc} | {tail}", flush=True)

    print("[AUTO-GRAD] Running live ESA Gaia DR4 vetting across all graduated runs...", flush=True)
    subprocess.run([
        args.python, "-u", str(scripts_dir / "gaia_dr4_vet.py"),
        "--enrich-runs-dir", str(runs_dir),
        "--cache-dir", str(stat_root / "gaia_dr4_cache"),
    ], check=False)

    sys_script = scripts_dir / "sys_ttv_audit.py"
    if sys_script.exists():
        print("[AUTO-GRAD] Running TESS SAP_BKG / momentum-dump / O-C TTV audit across all graduated runs...", flush=True)
        subprocess.run([
            args.python, "-u", str(sys_script),
            "--enrich-runs-dir", str(runs_dir),
            "--astro-work", str(astro_work),
        ], check=False)

    print("[AUTO-GRAD] Running live ExoFOP/NEA/arXiv novelty, ephemerides & CTOI brief generation...", flush=True)
    subprocess.run([
        args.python, "-u", str(scripts_dir / "followup_readiness.py"),
        "--enrich-runs-dir", str(runs_dir),
    ], check=False)

    fig_script = scripts_dir / "make_vetting_figure.py"
    if not args.skip_figures and fig_script.exists():
        print("[AUTO-GRAD] Generating 4-panel publication vetting figures (PNG + PDF)...", flush=True)
        subprocess.run([
            args.python, "-u", str(fig_script),
            "--enrich-runs-dir", str(runs_dir),
            "--astro-work", str(astro_work),
            "--web-figures-dir", str(out_root / "figures"),
        ], check=False)

    if not args.skip_pack:
        print("[AUTO-GRAD] Repacking Exoplanet.md console replay bundles...", flush=True)
        subprocess.run([
            args.python, str(scripts_dir / "pack_replays.py"), "--reuse-existing",
            "--astro-work", str(astro_work), "--stat-val-runs", str(runs_dir), "--out-root", str(out_root),
        ], check=True)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
