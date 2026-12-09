"""Configuration and path helpers for AstroBox."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def default_data_root() -> Path:
    env = os.environ.get("ASTROBOX_DATA")
    if env:
        return Path(env).expanduser().resolve()
    if Path("/data/astrobox").exists():
        return Path("/data/astrobox")
    return (Path.home() / "astrobox-data").resolve()


def default_workers() -> int:
    env = os.environ.get("ASTROBOX_WORKERS")
    if env and env.isdigit():
        return max(1, int(env))
    # Conservative local default: half physical cores (or 4 min), leaving headroom for OS/other jobs.
    cpus = os.cpu_count() or 4
    return max(1, min(16, cpus // 4 if cpus >= 16 else max(1, cpus // 2)))


@dataclass(frozen=True)
class AstroBoxPaths:
    root: Path

    @property
    def catalogs(self) -> Path:
        return self.root / "catalogs"

    @property
    def spoc_lc(self) -> Path:
        return self.root / "spoc_lc"

    @property
    def spoc_tpf(self) -> Path:
        return self.root / "spoc_tpf"

    @property
    def qlp(self) -> Path:
        return self.root / "qlp"

    @property
    def meta_cache(self) -> Path:
        return self.root / "meta_cache"

    @property
    def jobs(self) -> Path:
        return self.root / "jobs"

    @property
    def runs(self) -> Path:
        return self.root / "runs"

    @property
    def spoc_index_db(self) -> Path:
        return self.catalogs / "spoc_index.sqlite"

    @property
    def jobs_db(self) -> Path:
        return self.jobs / "jobs.sqlite"

    def ensure_dirs(self) -> None:
        for d in (
            self.catalogs,
            self.spoc_lc,
            self.spoc_tpf,
            self.qlp,
            self.meta_cache,
            self.jobs,
            self.runs,
        ):
            d.mkdir(parents=True, exist_ok=True)
