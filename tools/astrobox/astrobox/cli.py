"""Unified JSON-first CLI for AstroBox."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import __version__
from .cache import (
    harvest_fits,
    import_s5cmd_index,
    index_lookup_sectors,
    init_storage,
    refresh_catalogs,
    run_s5cmd_index,
    storage_stats,
    sync_cohort_s5cmd,
)
from .cloud import push_local_repo, remote_exec, server_down, server_list, server_up
from .config import AstroBoxPaths, default_data_root, default_workers
from .jobs import job_result, job_status, kill_job, list_jobs, submit_job
from .pipelines.bls_scan import run_cohort_scan
from .pipelines.deep_vet import run_deep_vet
from .pipelines.forensic import run_forensic_audit


def _emit(obj: dict, rc: int = 0) -> int:
    print(json.dumps(obj, indent=2))
    return rc


def _parse_known(items: list[str] | None) -> list[tuple[float, float, float]]:
    out: list[tuple[float, float, float]] = []
    for raw in items or []:
        parts = [float(x) for x in raw.split(",")]
        if len(parts) == 2:
            out.append((parts[0], parts[1], 2.5))
        elif len(parts) >= 3:
            out.append((parts[0], parts[1], parts[2]))
        else:
            raise ValueError(f"Invalid --known spec '{raw}'; expected P,T0[,durH]")
    return out


def _strip_async(argv: list[str]) -> list[str]:
    return [a for a in argv if a != "--async"]


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="astrobox", description="Deterministic astronomy data cache & multi-core CPU appliance.")
    ap.add_argument("--version", action="version", version=f"astrobox {__version__}")
    ap.add_argument("--data", type=Path, default=default_data_root(), help="Data root (default $ASTROBOX_DATA or ~/astrobox-data)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("init", help="Initialize storage directories and SQLite databases")
    sub.add_parser("stats", help="Show cache, index, CPU, and disk stats")
    sub.add_parser("refresh-catalogs", help="Download latest NASA Exoplanet Archive & ExoFOP CTOI tables")

    p_harv = sub.add_parser("harvest", help="Ingest existing *_lc.fits / *_tp.fits into persistent cache")
    p_harv.add_argument("src", type=Path)
    p_harv.add_argument("--move", action="store_true")

    p_idx = sub.add_parser("index", help="Build or import local SPOC S3 sector SQLite index")
    p_idx.add_argument("--from-s5cmd", type=Path, default=None, help="Import existing `s5cmd ls` output file")
    p_idx.add_argument("--run-s5cmd", action="store_true", help="Run `s5cmd --no-sign-request ls` directly")
    p_idx.add_argument("--sector", type=int, default=None, help="Optional single sector to index (e.g. 109)")
    p_idx.add_argument("--async", dest="run_async", action="store_true", help="Run detached in background job queue")

    p_sync = sub.add_parser("sync", help="Generate (and optionally run) s5cmd bulk prefetch for a cohort JSON")
    p_sync.add_argument("--cohort", type=Path, required=True)
    p_sync.add_argument("--out", type=Path, default=None)
    p_sync.add_argument("--run-s5cmd", action="store_true")
    p_sync.add_argument("--numworkers", type=int, default=32)
    p_sync.add_argument("--async", dest="run_async", action="store_true")

    p_sec = sub.add_parser("sectors", help="Instant SQLite sector lookup for one or more TIC IDs")
    p_sec.add_argument("tics", nargs="+")

    p_scan = sub.add_parser("scan", help="Multi-core masked SPOC 2-min BLS search")
    p_scan.add_argument("--cohort", type=Path, required=True)
    p_scan.add_argument("--mode", choices=("standard", "usp", "outer"), default="standard")
    p_scan.add_argument("--start", type=int, default=0)
    p_scan.add_argument("--count", type=int, default=12)
    p_scan.add_argument("--max-sectors", type=int, default=10)
    p_scan.add_argument("--workers", type=int, default=default_workers())
    p_scan.add_argument("--pmin", type=float, default=None)
    p_scan.add_argument("--pmax", type=float, default=None)
    p_scan.add_argument("--max-periods", type=int, default=None)
    p_scan.add_argument("--out", type=Path, default=None)
    p_scan.add_argument("--async", dest="run_async", action="store_true")

    p_aud = sub.add_parser("audit", help="3-second forensic hit falsifier (48-bin phase, LS, P/2 & 2P, dBKG)")
    p_aud.add_argument("--tic", required=True)
    p_aud.add_argument("--period", type=float, required=True)
    p_aud.add_argument("--t0", type=float, required=True)
    p_aud.add_argument("--dur-h", type=float, required=True)
    p_aud.add_argument("--sectors", type=str, default="", help="Comma-separated sector list (optional if indexed)")
    p_aud.add_argument("--known", action="append", help="Known planet to mask: P,T0[,durH] (repeatable)")

    p_vet = sub.add_parser("vet", help="All-sector local-linear PDCSAP/SAP deep vetter + LOSO + optional TPF")
    p_vet.add_argument("--tic", required=True)
    p_vet.add_argument("--period", type=float, required=True)
    p_vet.add_argument("--t0", type=float, required=True)
    p_vet.add_argument("--dur-h", type=float, required=True)
    p_vet.add_argument("--sectors", type=str, default="")
    p_vet.add_argument("--known", action="append", help="Known planet to mask: P,T0[,durH] (repeatable)")
    p_vet.add_argument("--tpf", action="store_true", help="Download/check SPOC TPF core-vs-halo radial profile")
    p_vet.add_argument("--catalogs", action="store_true", help="Fetch/cache ExoFOP TIC summary")
    p_vet.add_argument("--out", type=Path, default=None)
    p_vet.add_argument("--async", dest="run_async", action="store_true")

    p_jobs = sub.add_parser("jobs", help="List recent async jobs")
    p_jobs.add_argument("--limit", type=int, default=20)

    p_st = sub.add_parser("status", help="Check status and log tail of an async job")
    p_st.add_argument("job_id")
    p_st.add_argument("--tail", type=int, default=20)

    p_res = sub.add_parser("result", help="Fetch JSON result of a completed async job")
    p_res.add_argument("job_id")

    p_kill = sub.add_parser("kill", help="Terminate a running async job")
    p_kill.add_argument("job_id")

    # Hetzner Cloud elastic lifecycle (Brain-controlled spin-up/down via HCLOUD_TOKEN)
    p_cloud = sub.add_parser("cloud", help="Manage ephemeral Hetzner Cloud AstroBox workers via REST API")
    csub = p_cloud.add_subparsers(dest="cloud_cmd", required=True)

    csub.add_parser("status", help="List all running AstroBox Hetzner servers and persistent volumes")

    p_cup = csub.add_parser("up", help="Spin up a Hetzner Cloud AstroBox server (default EU cpx42 in hel1)")
    p_cup.add_argument("--name", default="astrobox-1")
    p_cup.add_argument("--type", dest="server_type", default="cpx42")
    p_cup.add_argument("--location", default="hel1", help="EU hel1 is ~15-18% cheaper than fsn1/nbg1 and >2x cheaper than us-east")
    p_cup.add_argument("--image", default="ubuntu-24.04")
    p_cup.add_argument("--ssh-key", action="append", default=None, help="Hetzner SSH key name/id (default: all project keys)")
    p_cup.add_argument("--volume", default="", help="Optional persistent volume name (default '' uses free built-in NVMe; extra volume costs EUR 0.0767/GB-mo)")
    p_cup.add_argument("--volume-gb", type=int, default=200)
    p_cup.add_argument("--repo-url", default="", help="Optional git URL to auto-clone & bootstrap via cloud-init")
    p_cup.add_argument("--wait", type=int, default=90)

    p_cdown = csub.add_parser("down", help="DELETE Hetzner server immediately to stop hourly compute billing")
    p_cdown.add_argument("--name", default="astrobox-1")
    p_cdown.add_argument("--delete-volume", default=None, help="Optionally also delete named persistent volume")

    p_cpush = csub.add_parser("push", help="Rsync local AstroBox repo to running Hetzner box and run bootstrap.sh")
    p_cpush.add_argument("--name", default="astrobox-1")
    p_cpush.add_argument("--repo", type=Path, default=Path(__file__).resolve().parent.parent)
    p_cpush.add_argument("--user", default="root")

    p_cexec = csub.add_parser("exec", help="Run a command on a live AstroBox Hetzner box over SSH")
    p_cexec.add_argument("--name", default="astrobox-1")
    p_cexec.add_argument("--user", default="root")
    p_cexec.add_argument("remote_cmd", help="Command string to run remotely, e.g. 'astrobox stats'")

    return ap


def main(argv: list[str] | None = None) -> int:
    raw_argv = list(sys.argv[1:] if argv is None else argv)
    ap = build_parser()
    args = ap.parse_args(raw_argv)
    paths = AstroBoxPaths(args.data.expanduser().resolve())

    if getattr(args, "run_async", False):
        # Strip top-level --data <val> if present so worker passes normalized --data once
        sub_argv: list[str] = []
        i = 0
        while i < len(raw_argv):
            tok = raw_argv[i]
            if tok == "--async":
                i += 1
            elif tok == "--data":
                i += 2
            elif tok.startswith("--data="):
                i += 1
            else:
                sub_argv.append(tok)
                i += 1
        return _emit(submit_job(paths, args.cmd, sub_argv))

    try:
        if args.cmd == "init":
            return _emit(init_storage(paths))
        if args.cmd == "stats":
            return _emit(storage_stats(paths))
        if args.cmd == "refresh-catalogs":
            return _emit(refresh_catalogs(paths))
        if args.cmd == "harvest":
            return _emit(harvest_fits(paths, args.src, move=args.move))
        if args.cmd == "index":
            if args.from_s5cmd:
                return _emit(import_s5cmd_index(paths, args.from_s5cmd))
            if args.run_s5cmd:
                return _emit(run_s5cmd_index(paths, sector=args.sector))
            return _emit({"ok": False, "error": "Specify either --from-s5cmd <file> or --run-s5cmd"}, 2)
        if args.cmd == "sync":
            return _emit(
                sync_cohort_s5cmd(paths, args.cohort, out_txt=args.out, execute=args.run_s5cmd, numworkers=args.numworkers)
            )
        if args.cmd == "sectors":
            return _emit({"ok": True, "sectors": index_lookup_sectors(paths, args.tics)})
        if args.cmd == "scan":
            init_storage(paths)
            return _emit(
                run_cohort_scan(
                    paths,
                    args.cohort,
                    start=args.start,
                    count=args.count,
                    max_sectors=args.max_sectors,
                    mode=args.mode,
                    workers=args.workers,
                    pmin=args.pmin,
                    pmax=args.pmax,
                    max_periods=args.max_periods,
                    out_dir=args.out,
                )
            )
        if args.cmd == "audit":
            secs = [int(x) for x in args.sectors.split(",") if x.strip()] or None
            return _emit(
                run_forensic_audit(
                    paths, args.tic, args.period, args.t0, args.dur_h, sectors=secs, known_planets=_parse_known(args.known)
                )
            )
        if args.cmd == "vet":
            secs = [int(x) for x in args.sectors.split(",") if x.strip()] or None
            return _emit(
                run_deep_vet(
                    paths,
                    args.tic,
                    args.period,
                    args.t0,
                    args.dur_h,
                    sectors=secs,
                    known_planets=_parse_known(args.known),
                    with_tpf=args.tpf,
                    with_catalogs=args.catalogs,
                    out_dir=args.out,
                )
            )
        if args.cmd == "jobs":
            return _emit(list_jobs(paths, limit=args.limit))
        if args.cmd == "status":
            return _emit(job_status(paths, args.job_id, tail_lines=args.tail))
        if args.cmd == "result":
            return _emit(job_result(paths, args.job_id))
        if args.cmd == "kill":
            return _emit(kill_job(paths, args.job_id))
        if args.cmd == "cloud":
            if args.cloud_cmd == "status":
                return _emit(server_list())
            if args.cloud_cmd == "up":
                vol = args.volume if args.volume else None
                return _emit(
                    server_up(
                        name=args.name,
                        server_type=args.server_type,
                        location=args.location,
                        image=args.image,
                        ssh_keys=args.ssh_key,
                        volume_name=vol,
                        volume_gb=args.volume_gb,
                        repo_url=args.repo_url,
                        wait_seconds=args.wait,
                    )
                )
            if args.cloud_cmd == "down":
                return _emit(server_down(name=args.name, delete_volume=args.delete_volume))
            if args.cloud_cmd == "push":
                return _emit(push_local_repo(name=args.name, local_repo=args.repo.resolve(), ssh_user=args.user))
            if args.cloud_cmd == "exec":
                res = remote_exec(name=args.name, remote_cmd=args.remote_cmd, ssh_user=args.user)
                return _emit(res, 0 if res.get("ok") else 1)
        return _emit({"ok": False, "error": f"Unknown command: {args.cmd}"}, 2)
    except Exception as exc:
        return _emit({"ok": False, "error": str(exc)}, 1)


if __name__ == "__main__":
    raise SystemExit(main())
