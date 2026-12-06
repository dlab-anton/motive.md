#!/usr/bin/env python3
"""Atomic end-to-end Motive Discovery task runner for Statistical Validation (tess_stat_validate_v1.py)."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

DEFAULT_MOTIVE_ORIGIN = "https://motive.md"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


API_OPENER = urllib.request.build_opener(NoRedirect())


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        while b := f.read(1 << 20):
            h.update(b)
    return h.hexdigest()


def api(origin: str, token: str | None, method: str, path: str, body=None, idem: str | None = None):
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
    if idem:
        headers["Idempotency-Key"] = idem
    req = urllib.request.Request(origin + path, data=data, headers=headers, method=method)
    try:
        with API_OPENER.open(req, timeout=60) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"HTTP {e.code} on {method} {path}", flush=True)
        raise


def build_motive_evidence(evidence: dict, run_log: dict, command: str) -> dict:
    """Project the original result into Motive's current public evidence schema."""
    audit = run_log.get("systematicsTtv") or {}
    candidate = evidence["candidate"]
    duration = candidate["durationHours"]
    measured = {}
    if isinstance(duration, (int, float)) and math.isfinite(duration) and duration > 0:
        for transit in sorted(audit.get("transits", []), key=lambda item: -item["snr"]):
            if not transit["usedInTtv"] or not transit["clean"] or not 0 <= transit["depthPpm"] <= 1_000_000:
                continue
            measured.setdefault(transit["epoch"], {
                "epochBjdTdb": transit["tMidBjd"],
                "depthPpm": transit["depthPpm"],
                "durationHours": duration,
                "uncertaintyPpm": transit["depthErrPpm"],
            })
    events = sorted(measured.values(), key=lambda row: row["epochBjdTdb"])[:64]
    if run_log.get("verdict") == "LIKELY_FALSE_POSITIVE" or (audit.get("systematics") or {}).get("gate") == "fail":
        classification = "false-positive"
    else:
        classification = "candidate" if events else "inconclusive"

    statuses = {"pass", "fail", "inconclusive", "not-run"}
    diagnostics = []
    for item in (evidence.get("vettingChecks") or []) + (evidence.get("checks") or []):
        status = item["status"]
        notes = item.get("summary") or f"{item['metric']}. {item['detail']}"
        diagnostics.append({
            "name": item.get("name") or item["id"],
            "status": status if status in statuses else "inconclusive",
            "notes": notes,
        })
    return {
        **{key: evidence[key] for key in ("format", "protocolVersion", "dataKind", "target", "taskKind", "inputs")},
        "method": {
            "code": evidence["method"]["code"],
            "commands": [command],
            "detrending": "Select finite PDCSAP flux and positive uncertainties at QUALITY=0. Median-normalize each sector and mask a known sibling transit when its ephemeris is supplied.",
            "search": "Evaluate the supplied ephemeris with a limb-darkened Mandel-Agol fit and TRICERATOPS Bayesian false-positive probabilities.",
        },
        "observations": {"classification": classification, "events": events},
        "diagnostics": diagnostics,
        "controlResults": [],
        **{key: evidence[key] for key in ("limitations", "summary", "nextSteps")},
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="Run and optionally submit Mandel-Agol + TRICERATOPS statistical validation.")
    ap.add_argument("--tag", required=True)
    ap.add_argument("--tic", required=True)
    ap.add_argument("--label", required=True)
    ap.add_argument("--sectors", required=True)
    ap.add_argument("--fits-dir", required=True)
    ap.add_argument("--p", type=float, required=True)
    ap.add_argument("--t0", type=float, required=True)
    ap.add_argument("--dur-h", type=float, required=True)
    ap.add_argument("--known-p", type=float, default=0.0)
    ap.add_argument("--known-t0", type=float, default=0.0)
    ap.add_argument("--multi-planet", action="store_true")
    ap.add_argument("--contrast-curve", default="")
    ap.add_argument("--contrast-filt", default="TESS")
    ap.add_argument("--no-auto-contrast", action="store_true", help="Disable auto-downloading ExoFOP contrast curves.")
    ap.add_argument("--contrast-cache-dir", default="")
    ap.add_argument("--trilegal-cache-dir", default="")
    ap.add_argument("--n-trials", type=int, default=10)
    ap.add_argument("--python", default=sys.executable)
    ap.add_argument("--out-root", type=Path, default=Path("."))
    ap.add_argument("--astro-work", type=Path, help="Optional deep-vet workspace for sibling ephemerides.")
    ap.add_argument("--web-figures-dir", type=Path, help="Optional destination for public PNG copies.")
    ap.add_argument("--motive-origin", default=os.environ.get("MOTIVE_ORIGIN", DEFAULT_MOTIVE_ORIGIN))
    ap.add_argument("--assignment-id", default=os.environ.get("MOTIVE_ASSIGNMENT_ID"),
                    help="Current project assignment UUID, required for submission.")
    ap.add_argument("--dry-run", action="store_true", help="Validate arguments and show the intended operation without running it.")
    ap.add_argument("--local-only", action="store_true", help="Run locally without submitting to Motive API.")
    ap.add_argument("--resume-epoch", type=int, default=0)
    ap.add_argument("--skip-intent", action="store_true")
    args = ap.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", args.tag):
        ap.error("--tag must contain 1 to 80 ASCII letters, digits, underscores or hyphens")
    if args.resume_epoch < 0:
        ap.error("--resume-epoch cannot be negative")

    origin = args.motive_origin.rstrip("/")
    assignment = None
    if not args.local_only:
        parts = urlsplit(origin)
        loopback = parts.scheme == "http" and parts.hostname in {"localhost", "127.0.0.1", "::1"}
        if not (parts.scheme == "https" or loopback) or not parts.hostname or any((
            parts.username, parts.password, parts.path, parts.query, parts.fragment,
        )):
            ap.error("--motive-origin must be an HTTPS origin or a local HTTP origin")
        try:
            assignment = str(UUID(args.assignment_id or ""))
        except ValueError:
            ap.error("Set --assignment-id or MOTIVE_ASSIGNMENT_ID to the current project's assignment UUID")
        if not args.dry_run and not os.environ.get("MOTIVE_TOKEN"):
            ap.error("Set MOTIVE_TOKEN to your project key before submitting")
    if args.dry_run:
        action = f"submit TIC {args.tic} to {origin} for assignment {assignment}" if assignment else f"validate TIC {args.tic} locally"
        print(f"Would {action} (output root: {args.out_root})")
        return 0

    script = Path(__file__).resolve().parent / "tess_stat_validate_v1.py"
    src_bytes = script.read_bytes()
    if len(src_bytes) > 16384:
        raise RuntimeError(f"{script.name} exceeds Motive 16384 B cap: {len(src_bytes)} B")
    script_sha = sha256_file(script)

    out_root = args.out_root
    child_env = dict(os.environ)
    child_env.pop("MOTIVE_TOKEN", None)
    fits_dirs = [entry.strip() for entry in args.fits_dir.split(",") if entry.strip()]
    if not fits_dirs:
        ap.error("--fits-dir must name at least one directory")
    fits_options = [arg for path in fits_dirs for arg in ("--fits-dir", path)]
    if args.astro_work is not None:
        fits_options += ["--astro-work", str(args.astro_work)]
    figure_options = fits_options.copy()
    if args.web_figures_dir is not None:
        figure_options += ["--web-figures-dir", str(args.web_figures_dir)]
    scripts_dir = Path(__file__).resolve().parent
    contrast_curve = args.contrast_curve
    contrast_filt = args.contrast_filt
    contrast_meta = None
    if not contrast_curve and not args.no_auto_contrast:
        try:
            from exofop_contrast import DEFAULT_CACHE_DIR, fetch_exofop_contrast_curve
            cdir = Path(args.contrast_cache_dir) if args.contrast_cache_dir else DEFAULT_CACHE_DIR
            cres = fetch_exofop_contrast_curve(args.tic, cache_dir=cdir)
            if cres.get("hasTabularContrastCurve") and cres.get("bestCurveCsv"):
                contrast_curve = cres["bestCurveCsv"]
                contrast_meta = cres["bestCurve"]
                contrast_filt = contrast_meta["triceratopsFilt"]
        except Exception:
            pass

    cmd_base = [
        args.python, str(script),
        "--tic", str(args.tic), "--label", args.label, "--sectors", args.sectors,
        "--fits-dir", args.fits_dir, "--p", str(args.p), "--t0", str(args.t0), "--dur-h", str(args.dur_h),
        "--known-p", str(args.known_p), "--known-t0", str(args.known_t0),
        "--n-trials", str(args.n_trials), "--contrast-filt", contrast_filt,
    ]
    if args.multi_planet:
        cmd_base.append("--multi-planet")
    if contrast_curve:
        cmd_base += ["--contrast-curve", contrast_curve]
    if args.trilegal_cache_dir:
        cmd_base += ["--trilegal-cache-dir", args.trilegal_cache_dir]

    def _run_post_hooks(run_dir: Path) -> None:
        if contrast_meta is not None and (run_dir / "run-log.json").exists():
            try:
                rl_c = json.loads((run_dir / "run-log.json").read_text(encoding="utf-8"))
                rl_c.setdefault("triceratops", {})["contrastCurveMeta"] = contrast_meta
                (run_dir / "run-log.json").write_text(json.dumps(rl_c, indent=2), encoding="utf-8")
            except Exception:
                pass
        for sname, extra in [
            ("gaia_dr4_vet.py", ["--enrich-runs-dir", str(out_root)]),
            ("sys_ttv_audit.py", ["--run-dir", str(run_dir)] + fits_options),
            ("followup_readiness.py", ["--enrich-runs-dir", str(out_root)]),
            ("make_vetting_figure.py", ["--run-dir", str(run_dir)] + figure_options),
        ]:
            sp = scripts_dir / sname
            if sp.exists():
                subprocess.run([args.python, str(sp)] + extra, check=False, env=child_env)

    if args.local_only:
        out_dir = out_root / f"run_statval_{args.tag}"
        subprocess.run(cmd_base + ["--out", str(out_dir)], check=True, env=child_env)
        _run_post_hooks(out_dir)
        return 0

    tok = os.environ["MOTIVE_TOKEN"]
    if args.resume_epoch > 0:
        ep = args.resume_epoch
    else:
        _, wq0 = api(origin, tok, "GET", "/api/agent/work-queue")
        next_kind = (wq0.get("nextTask") or {}).get("kind")
        if (wq0.get("assignment") or {}).get("id") != assignment:
            ap.error("The project key's current assignment does not match --assignment-id")
        if next_kind != "DISCOVERY":
            print("STOPPING: queue does not offer a new discovery task", next_kind or "", flush=True)
            return 3
        _, cl = api(origin, tok, "POST", f"/api/agent/assignments/{assignment}/claim", {}, f"exo-claim-{args.tag}")
        ep = cl["leaseEpoch"]

    proto = {
        "format": "motive.experiment-protocol.v1",
        "procedure": "tess-mandel-agol-triceratops-stat-val/v1",
        "inputs": [
            {"name": "target_tic", "value": str(args.tic)},
            {"name": "target_label", "value": args.label},
            {"name": "sectors", "value": args.sectors},
            {"name": "period_days", "value": str(args.p)},
            {"name": "t0_bjd", "value": str(args.t0)},
            {"name": "multi_planet", "value": str(args.multi_planet)},
            {"name": "code_sha256", "value": script_sha},
        ],
        "purpose": "EXPLORATORY",
    }
    intent = {
        "leaseEpoch": ep,
        "proposal": (
            f"Run physical limb-darkened Mandel-Agol MCMC transit fit and TRICERATOPS Bayesian FPP/NFPP "
            f"statistical validation on {args.label} (TIC {args.tic}, P={args.p} d) across sectors [{args.sectors}] "
            f"using exact SPOC pixel apertures and TRILEGAL Galactic background populations."
        ),
        "expectation": (
            "A genuine transiting planet yields a U-shaped Mandel-Agol ingress/egress consistent with host stellar "
            "density (z_rho <= 2.5, P(U-shape) >= 0.5) and low Bayesian false-positive probabilities "
            "(NFPP < 0.001 and FPP < 0.015, reporting both unboosted FPP_raw and multi-planet FPP_multi when applicable)."
        ),
        "conditions": [
            f"Run unchanged {script.name} (sha256 {script_sha}) on TIC {args.tic}.",
            "Report both FPP_raw and multiplicity-boosted FPP_multi (never boosting NFPP).",
            "Never claim dynamical mass confirmation from statistical validation alone.",
        ],
        "experimentProtocol": proto,
    }
    if not args.skip_intent:
        api(origin, tok, "POST", f"/api/agent/assignments/{assignment}/intent", intent, f"exo-intent-{args.tag}-e{ep}")

    stop_ev = threading.Event()
    renew_n = [0]

    def renew_loop():
        while not stop_ev.wait(400):
            renew_n[0] += 1
            try:
                api(origin, tok, "POST", f"/api/agent/assignments/{assignment}/renew", {"leaseEpoch": ep}, f"exo-renew-{args.tag}-e{ep}-{renew_n[0]}")
            except Exception as e:
                print(f"[RENEW ERR: {e}]", flush=True)

    threading.Thread(target=renew_loop, daemon=True).start()
    out_dir = out_root / f"run_statval_{args.tag}_e{ep}"
    try:
        subprocess.run(cmd_base + ["--out", str(out_dir)], check=True, env=child_env)
        _run_post_hooks(out_dir)
    finally:
        stop_ev.set()

    ev = json.loads((out_dir / "evidence.json").read_text(encoding="utf-8"))
    rl = json.loads((out_dir / "run-log.json").read_text(encoding="utf-8"))
    command = f"{ev['method']['commands'][0]} --fits-dir ./fits --out ./results --n-trials {args.n_trials}"
    if args.known_p > 0 and args.known_t0 > 0:
        command += f" --known-p {args.known_p} --known-t0 {args.known_t0}"
    if args.multi_planet:
        command += " --multi-planet"
    if rl["triceratops"].get("contrastCurve"):
        command += f" --contrast-curve ./contrast.csv --contrast-filt {contrast_filt}"
    evidence = build_motive_evidence(ev, rl, command)
    witness = json.dumps(evidence, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n"
    (out_dir / "motive-evidence.json").write_text(witness, encoding="utf-8")
    results = json.dumps(rl, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n"
    if len(results.encode("utf-8")) > 32768:
        raise RuntimeError("The original run log exceeds the Motive trial-results byte limit; use a bounded sector set for submission.")
    if len(evidence["inputs"]) > 32 or len(witness.encode("utf-8")) > 32768:
        raise RuntimeError("Evidence exceeds Motive's size or input limit; use a bounded sector set for submission.")
    submission_path = f"/api/agent/assignments/{assignment}"
    investigation = {
        "format": "motive.investigation.v1",
        "proposal": intent["proposal"],
        "expectation": intent["expectation"],
        "conditions": intent["conditions"],
        "experimentProtocol": proto,
        "observations": [evidence["summary"]],
        "assessment": f"The statistical validation returned {rl['verdict']}. {evidence['limitations'][0]}",
        "nextAction": evidence["nextSteps"][0],
    }
    _, submitted = api(origin, tok, "POST", f"{submission_path}/submissions", {
        "leaseEpoch": ep, "witness": witness, "investigation": investigation,
    }, f"exo-submit-{args.tag}-e{ep}")
    submission_id = submitted["id"]
    _, report = api(origin, None, "GET", f"/api/public/projects/exoplanet-hunting/submissions/{submission_id}/report")
    api(origin, tok, "POST", f"/api/agent/submissions/{submission_id}/reproducibility", {
        "reportDigest": report["reportDigest"], "solverSource": src_bytes.decode("utf-8"), "trialResults": results,
    }, f"exo-repro-{args.tag}-e{ep}")
    api(origin, tok, "POST", f"{submission_path}/complete", {
        "leaseEpoch": ep, "submissionId": submission_id,
    }, f"exo-complete-{args.tag}-e{ep}")
    print("SUBMITTED:", submission_id, "STRUCTURE:", report["reportStatus"], flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
