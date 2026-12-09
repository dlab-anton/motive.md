---
name: astrobox
description: Optional. Offload heavy TESS exoplanet data syncing, multi-core BLS transit searches, 3-second forensic hit falsification, and all-sector deep vetting to an elastic Hetzner Cloud AstroBox worker (or local cache) via JSON-first CLI. Attach to astronomy research projects when you need fast parallel CPU compute and persistent FITS caching without loading the local workstation.
---

# AstroBox (`astrobox.md`) — Elastic Astronomy Compute & Data Skill

AstroBox is a **deterministic, zero-LLM astronomy data cache and multi-core CPU appliance**. Keep all scientific judgment, cohort design, literature checks, and reporting in your own agent loop, and offload `s5cmd` TESS syncing, multi-core BLS searches, forensic falsification, and deep vetting to an ephemeral **Hetzner Cloud** worker (or local cache).

Every command emits **compact JSON on `stdout`** (progress logs go to `stderr`).

---

## Prerequisites & Security

- **Install:** AstroBox is open source (MIT) in the Motive repository: `git clone https://github.com/dlab-anton/motive.md && ./motive.md/tools/astrobox/bootstrap.sh`. It needs Python 3.10+ on Linux.
- **CLI binary:** `astrobox` on your `PATH` after `bootstrap.sh` (commonly `~/.local/bin/astrobox`). Set `ASTROBOX_BIN` if it lives elsewhere.
- **Hetzner credentials:** Loaded via `source ~/.config/astrobox/env` (exports `HCLOUD_TOKEN`). **Never** print, log, commit, or embed `HCLOUD_TOKEN` in any file, command echo, or artifact.
- **Recommended server (live-benchmarked):** EU **`cpx42` in `hel1` (Helsinki)** — 8 vCPU, 16 GB RAM, 320 GB NVMe, **€0.111/hr** (€69.49/mo cap, ~15–18% cheaper than `fsn1`/`nbg1` and >2× cheaper than US Ashburn). For larger sweeps, use **`cpx52` in `hel1`** (12 vCPU, 24 GB RAM, 480 GB NVMe, €0.162/hr).
- **Storage choice (DEFAULT: `--volume ""` — no extra Volume):**
  - **Default (recommended):** `--volume ""` uses the server's **free built-in 320 GB NVMe** (`cpx42`) or **480 GB NVMe** (`cpx52`). Cold S3 downloads from `hel1` only add ~7 s per 24 FITS files, and total cost drops to **$0.00/hr** the instant you run `astrobox cloud down`.
  - **Only if reusing 100+ GB across multiple daily spin-ups:** `--volume astrobox-data --volume-gb 200` (costs **€0.0767/GB-mo ≈ €15.34/mo** continuously even while the server is deleted—do **not** create a Volume unless explicitly requested).

---

## End-to-End Production Runbook (Brain → Hetzner Muscle)

```bash
source ~/.config/astrobox/env
AB="${ASTROBOX_BIN:-astrobox}"
NAME="astrobox-1"

# 1. Always check first to reuse an existing worker or confirm 0 running servers
"$AB" cloud status

# 2. Spin up worker (~15 s, uses free built-in 320 GB NVMe -> $0.00/hr after teardown)
"$AB" cloud up --name "$NAME" --type cpx42 --location hel1 --volume ""

# 3. Wait for cloud-init (~20 s), push local AstroBox repo & bootstrap (~35 s)
"$AB" cloud exec --name "$NAME" "cloud-init status --wait >/dev/null 2>&1 || true"
"$AB" cloud push --name "$NAME"
"$AB" cloud exec --name "$NAME" "astrobox stats"
```

### Warm the Local S3 Sector Index (Once per Persistent Volume, ~3 min)
If `index_rows == 0` in `astrobox stats`, build the full AWS Open Data SPOC `_lc.fits` SQLite index (replaces slow MAST API calls with `<10 ms` local lookups):
```bash
"$AB" cloud exec --name "$NAME" "astrobox refresh-catalogs"
"$AB" cloud exec --name "$NAME" "astrobox index --run-s5cmd --async"
# Poll until status == COMPLETED:
"$AB" cloud exec --name "$NAME" "astrobox status <job_id>"
```
*(Or index a single sector in ~15 s: `astrobox index --run-s5cmd --sector 74`.)*

### Upload Cohort, Scan, Audit, and Deep-Vet
Get the server IP from `astrobox cloud status` (`servers[0].ipv4`), upload your cohort JSON, and dispatch detached `--async` jobs (so SSH never times out):

```bash
IP="$("$AB" cloud status | python3 -c 'import sys,json; print(json.load(sys.stdin)["servers"][0]["ipv4"])')"
scp -o StrictHostKeyChecking=accept-new /path/to/cohort.json "root@${IP}:/data/astrobox/catalogs/cohort.json"

# Optional for large cohorts (50+ hosts): bulk-prefetch all uncached FITS via s5cmd (~32 workers)
"$AB" cloud exec --name "$NAME" "astrobox sync --cohort /data/astrobox/catalogs/cohort.json --run-s5cmd --numworkers 32 --async"

# Multi-core masked BLS search (`standard`: 0.52-20 d | `usp`: 0.18-0.52 d | `outer`: 20-65 d)
# Use --workers 8 on cpx42 (or --workers 12 on cpx52). 12 hosts x 6 sectors takes ~90-110 s!
"$AB" cloud exec --name "$NAME" \
  "astrobox scan --cohort /data/astrobox/catalogs/cohort.json --mode standard --start 0 --count 24 --max-sectors 14 --workers 8 --out /data/astrobox/runs/batch01 --async"

# Poll & fetch compact JSON results
"$AB" cloud exec --name "$NAME" "astrobox status <job_id>"
"$AB" cloud exec --name "$NAME" "astrobox result <job_id>"
```

**Run the 3-second forensic falsifier on EVERY `PROMISING` or `MARGINAL` hit BEFORE deep vetting:**
```bash
"$AB" cloud exec --name "$NAME" \
  "astrobox audit --tic <TIC> --period <P> --t0 <T0> --dur-h <DUR_H> --known <KP,KT0,KDUR_H>"
```
- Only deep-vet hits that return `"verdict": "PASS_FOR_DEEP_VET"` (or have a concrete physical exception such as strong TTVs).
- Reject hits flagged for `SINUSOIDAL_OOT` (48-bin OOT `max |z| >= 4.0σ`), `ROTATION_HARMONIC`, `BACKGROUND_SPIKE`, `SAP_MISMATCH`, or `SECTOR_INCONSISTENT`.

**Deep-vet surviving hits (all-sector local-linear PDCSAP/SAP, odd/even, `sec05`, LOSO, TPF radial profile, ExoFOP cache):**
```bash
"$AB" cloud exec --name "$NAME" \
  "astrobox vet --tic <TIC> --period <P> --t0 <T0> --dur-h <DUR_H> --known <KP,KT0,KDUR_H> --tpf --catalogs --out /data/astrobox/runs/vet_<TIC> --async"
```

**Copy results back to your local workspace BEFORE tearing down:**
```bash
scp -r -o StrictHostKeyChecking=accept-new "root@${IP}:/data/astrobox/runs/*" /path/to/local/results/
```

---

## Mandatory Teardown (Billing Safety)

**ALWAYS run this before finishing or pausing a session:**
```bash
"$AB" cloud down --name "$NAME"
"$AB" cloud status   # MUST confirm "running_servers": 0
```
- Hetzner Cloud **continues billing powered-off servers**. `astrobox cloud down` **deletes** the server immediately so compute drops to **$0.00/hr**, while keeping `astrobox-data` intact (pass `--delete-volume astrobox-data` only if you intentionally want to wipe the persistent cache).

---

## Local Mode (No Cloud Required)
All scientific commands (`init`, `stats`, `refresh-catalogs`, `index`, `sync`, `sectors`, `scan`, `audit`, `vet`, `jobs/status/result`) also run locally on Ubuntu using `ASTROBOX_DATA=~/astrobox-data` (use `--workers 4` when sharing the desktop with other agents so RAM stays comfortable).

## Scientific Guardrails
- Never claim planet confirmation from TESS photometry alone.
- Always cross-check ExoFOP, Gaia DR3 (`RUWE`, `NSS`), SPOC DVR XMLs, and published literature before calling any candidate novel.
- Never delete files inside `/data/astrobox/spoc_lc/` after a batch—it is a permanent shared cache.
