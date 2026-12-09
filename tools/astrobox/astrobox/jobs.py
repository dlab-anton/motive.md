"""Lightweight SQLite-backed detached async job runner for SSH-friendly execution."""
from __future__ import annotations

import json
import os
import signal
import sqlite3
import subprocess
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

from .cache import init_storage
from .config import AstroBoxPaths


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _pid_alive(pid: int | None) -> bool:
    if not pid or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def submit_job(paths: AstroBoxPaths, kind: str, cli_args: list[str]) -> dict:
    """Spawn a detached `astrobox` subprocess and record it in jobs.sqlite."""
    init_storage(paths)
    job_id = f"{kind}-{uuid.uuid4().hex[:8]}"
    log_path = paths.jobs / f"{job_id}.log"
    result_path = paths.jobs / f"{job_id}.result.json"
    created = _utc_now()

    cmd = [
        sys.executable,
        "-m",
        "astrobox.jobs",
        "--root",
        str(paths.root),
        "--job-id",
        job_id,
        "--",
        *cli_args,
    ]
    with sqlite3.connect(paths.jobs_db) as cn:
        cn.execute(
            "INSERT INTO jobs (id, kind, status, pid, created_utc, cmd_json, log_path, result_path) "
            "VALUES (?, ?, 'QUEUED', NULL, ?, ?, ?, ?)",
            (job_id, kind, created, json.dumps(cli_args), str(log_path), str(result_path)),
        )

    with log_path.open("ab") as logf:
        proc = subprocess.Popen(
            cmd,
            stdout=logf,
            stderr=logf,
            stdin=subprocess.DEVNULL,
            start_new_session=True,
            close_fds=True,
        )

    with sqlite3.connect(paths.jobs_db) as cn:
        cn.execute(
            "UPDATE jobs SET status='RUNNING', pid=?, started_utc=? WHERE id=?",
            (proc.pid, _utc_now(), job_id),
        )
    return {
        "ok": True,
        "job_id": job_id,
        "kind": kind,
        "status": "RUNNING",
        "pid": proc.pid,
        "log_path": str(log_path),
        "result_path": str(result_path),
    }


def _row_to_dict(row: tuple) -> dict:
    keys = (
        "id",
        "kind",
        "status",
        "pid",
        "created_utc",
        "started_utc",
        "finished_utc",
        "exit_code",
        "cmd_json",
        "log_path",
        "result_path",
        "error",
    )
    d = dict(zip(keys, row))
    d["cmd"] = json.loads(d.pop("cmd_json"))
    if d["status"] == "RUNNING" and not _pid_alive(d["pid"]):
        d["status"] = "EXITED_UNEXPECTEDLY"
    return d


def list_jobs(paths: AstroBoxPaths, limit: int = 20) -> dict:
    init_storage(paths)
    with sqlite3.connect(paths.jobs_db) as cn:
        rows = cn.execute(
            "SELECT id,kind,status,pid,created_utc,started_utc,finished_utc,exit_code,cmd_json,log_path,result_path,error "
            "FROM jobs ORDER BY created_utc DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return {"ok": True, "jobs": [_row_to_dict(r) for r in rows]}


def job_status(paths: AstroBoxPaths, job_id: str, tail_lines: int = 20) -> dict:
    init_storage(paths)
    with sqlite3.connect(paths.jobs_db) as cn:
        row = cn.execute(
            "SELECT id,kind,status,pid,created_utc,started_utc,finished_utc,exit_code,cmd_json,log_path,result_path,error "
            "FROM jobs WHERE id=?",
            (job_id,),
        ).fetchone()
    if not row:
        return {"ok": False, "error": f"Unknown job_id: {job_id}"}
    d = _row_to_dict(row)
    lp = Path(d["log_path"])
    if lp.exists() and tail_lines > 0:
        lines = lp.read_text(encoding="utf-8", errors="replace").splitlines()
        d["log_tail"] = lines[-tail_lines:]
    else:
        d["log_tail"] = []
    d["ok"] = True
    return d


def job_result(paths: AstroBoxPaths, job_id: str) -> dict:
    st = job_status(paths, job_id, tail_lines=0)
    if not st.get("ok"):
        return st
    rp = Path(st["result_path"])
    if rp.exists():
        return {"ok": True, "job_id": job_id, "status": st["status"], "result": json.loads(rp.read_text(encoding="utf-8"))}
    return {"ok": False, "job_id": job_id, "status": st["status"], "error": st.get("error") or "Result not ready yet."}


def kill_job(paths: AstroBoxPaths, job_id: str) -> dict:
    st = job_status(paths, job_id, tail_lines=0)
    if not st.get("ok"):
        return st
    pid = st.get("pid")
    killed = False
    if _pid_alive(pid):
        try:
            os.killpg(os.getpgid(pid), signal.SIGTERM)
            killed = True
        except OSError:
            pass
    with sqlite3.connect(paths.jobs_db) as cn:
        cn.execute(
            "UPDATE jobs SET status='KILLED', finished_utc=?, error='Killed by user' WHERE id=?",
            (_utc_now(), job_id),
        )
    return {"ok": True, "job_id": job_id, "killed": killed}


def _worker_entry() -> int:
    """Internal wrapper run in the detached child process to execute an astrobox command and capture JSON result."""
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--root", type=Path, required=True)
    ap.add_argument("--job-id", required=True)
    ap.add_argument("rest", nargs=argparse.REMAINDER)
    args = ap.parse_args()
    cli_args = [a for a in args.rest if a != "--"]
    if args.rest and args.rest[0] == "--":
        cli_args = args.rest[1:]

    paths = AstroBoxPaths(args.root)
    result_path = paths.jobs / f"{args.job_id}.result.json"
    cmd = [sys.executable, "-m", "astrobox.cli", "--data", str(paths.root), *cli_args]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=sys.stderr, text=True)
    finished = _utc_now()
    err = None
    status = "COMPLETED" if proc.returncode == 0 else "FAILED"
    if proc.stdout.strip():
        try:
            parsed = json.loads(proc.stdout)
            result_path.write_text(json.dumps(parsed, indent=2) + "\n", encoding="utf-8")
        except json.JSONDecodeError:
            result_path.write_text(
                json.dumps({"raw_stdout": proc.stdout[-4000:]}, indent=2) + "\n",
                encoding="utf-8",
            )
            if status == "COMPLETED":
                err = "Non-JSON stdout captured"
    elif status != "COMPLETED":
        err = f"Exited with code {proc.returncode}"

    with sqlite3.connect(paths.jobs_db) as cn:
        cn.execute(
            "UPDATE jobs SET status=?, finished_utc=?, exit_code=?, error=? WHERE id=?",
            (status, finished, proc.returncode, err, args.job_id),
        )
    return proc.returncode


if __name__ == "__main__":
    raise SystemExit(_worker_entry())
