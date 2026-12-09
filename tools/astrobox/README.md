# AstroBox

**Deterministic, zero-LLM astronomy data cache and multi-core CPU compute appliance for agentic exoplanet research.**

AstroBox is the **muscle** paired with any coding or science agent (Antigravity, Gemini CLI, Claude Code, Codex) as the **brain**. Instead of letting agents waste wall-clock time re-downloading MAST FITS files 1-by-1 on single threads—or burning \$30–\$100/day on serverless sandboxes—AstroBox runs on your local Linux workstation or a ~\$3/day Hetzner Server Auction bare-metal box and exposes a fast, **JSON-first CLI** over SSH/Tailscale.

## Why AstroBox?
- **No LLM on the box:** Zero API keys, zero vendor lock-in, 100% deterministic outputs with raw FITS SHA-256 provenance.
- **Zero duplicate downloads:** Sector-sharded persistent NVMe cache (`spoc_lc/sXXXX/`) with `.sha256` sidecars and a local `spoc_index.sqlite` built from AWS Open Data (`s3://stpubdata/tess/public/tid/`) via `s5cmd --no-sign-request`.
- **Swap-safe multi-core BLS:** Enforces `OPENBLAS_NUM_THREADS=1` / `OMP_NUM_THREADS=1` per worker process before `numpy` imports, paired with `ProcessPoolExecutor` across hosts and `ThreadPoolExecutor` across sectors.
- **3-second forensic falsifier (`astrobox audit`):** Immediately screens out stellar rotation harmonics, sinusoidal/ellipsoidal waves (`48`-bin OOT phase check), scattered-light background spikes (`dBKG`), and `SAP`/`PDCSAP` mismatches before spending time on TPF deep vetting.
- **Built-in async job queue (`--async`):** Long scans run detached via SQLite (`jobs.sqlite`) so SSH commands never time out.

---

## Quickstart

### Option A: Brain-Managed Elastic Hetzner Cloud (Recommended — Pay Only While Scanning)

Keep your ~120 GB TESS FITS cache on a **persistent Hetzner Volume** (`astrobox-data` in `fsn1`) and let your agent (or CLI) spin up an EU **`cpx52`** (12 vCPU, 24 GB RAM, **\$0.162/hr**, max \$101/mo) on demand and **delete it** the second the batch finishes:

```bash
# Install locally once
./bootstrap.sh

# Export your Hetzner Cloud API token (never commit tokens)
export HCLOUD_TOKEN="your-hetzner-cloud-api-token"

# Spin up cpx52 + auto-mount persistent 200 GB volume + sync local repo (~45 sec)
./hetzner/astrobox-up.sh
# Or directly via the REST API CLI:
astrobox cloud up --name astrobox-1 --type cpx52 --location fsn1 --volume astrobox-data --volume-gb 200
astrobox cloud push --name astrobox-1

# Drive the remote muscle (JSON stdout)
astrobox cloud exec --name astrobox-1 "astrobox refresh-catalogs"
astrobox cloud exec --name astrobox-1 "astrobox index --run-s5cmd --async"
astrobox cloud exec --name astrobox-1 "astrobox scan --cohort /data/astrobox/catalogs/cohort.json --workers 10 --async"

# Tear down (DELETES server -> $0/hr compute; keeps warm TESS cache volume!)
./hetzner/astrobox-down.sh
# Or directly:
astrobox cloud down --name astrobox-1
astrobox cloud status
```

> **Billing note:** On Hetzner Cloud, powering off a server does **not** stop billing. `astrobox cloud down` **deletes** the server immediately so hourly compute charges stop, while preserving `astrobox-data` for instant ~25-second warm restarts.

### Option B: Local Linux Workstation (or Persistent Bare-Metal Box)

```bash
./bootstrap.sh
astrobox refresh-catalogs
astrobox index --run-s5cmd --async
```

---

## CLI Reference (All Commands Output JSON on `stdout`)

```bash
# Elastic Hetzner Cloud lifecycle (uses HCLOUD_TOKEN env var, zero extra deps)
astrobox cloud status
astrobox cloud up --name astrobox-1 --type cpx52 --location fsn1 --volume astrobox-data --volume-gb 200
astrobox cloud push --name astrobox-1
astrobox cloud exec --name astrobox-1 "astrobox stats"
astrobox cloud down --name astrobox-1 [--delete-volume astrobox-data]

# Storage & data management
astrobox init
astrobox stats
astrobox refresh-catalogs
astrobox harvest /path/to/existing/fits
astrobox index --run-s5cmd [--sector 109] [--async]
astrobox sync --cohort cohort.json --run-s5cmd --numworkers 32 [--async]
astrobox sectors <TIC> [<TIC> ...]

# Scientific compute pipelines
astrobox scan --cohort cohort.json --mode {standard,usp,outer} \
  --start 0 --count 24 --max-sectors 14 --workers 16 --out /data/astrobox/runs/b1 [--async]

astrobox audit --tic <TIC> --period <P> --t0 <T0> --dur-h <DUR_H> \
  --known <KP,KT0,KDUR_H>

astrobox vet --tic <TIC> --period <P> --t0 <T0> --dur-h <DUR_H> \
  --known <KP,KT0,KDUR_H> --tpf --catalogs --out /data/astrobox/runs/vet_<TIC> [--async]

# Detached job management
astrobox jobs
astrobox status <job_id>
astrobox result <job_id>
astrobox kill <job_id>
```

### Agent Integration
Drop [skill/SKILL.md](skill/SKILL.md) into your agent's skills directory and point your agent at `ssh astrobox "astrobox ..."`.

## License
MIT
