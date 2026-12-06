# Exoplanet research pipeline

The scripts run statistical validation on TESS SPOC light curves, assess timing and background systematics, gather follow-up context, and pack the Exoplanet.md replay archive. Use Python 3.12 and install the dependencies in a virtual environment from `scripts/exoplanet/requirements.txt`.

## Input layout

Point `--astro-work` at a local workspace containing `run_vet_*`, `run_holdout_*`, and other completed `run_*` directories. Each completed run has `run-log.json`, `evidence.json`, and the corresponding public MAST `_lc.fits` and `_tp.fits` products under `fits/`. The replay packer can also consume cohort catalog JSON under `catalogs/` (`km_cohort_*.json` and `sibling_planet_*.json`). Keep the original files and their recorded SHA-256 hashes for reproducibility.

Statistical validation writes `run_statval_*` results under the chosen output root. The batch driver writes those runs to `STAT_ROOT/runs`. Gaia, contrast curves, and TRILEGAL use local caches. Follow-up readiness uses the bundled literature audit, with `--prior-mentions` or `EXOPLANET_PRIOR_MENTIONS` available for an updated registry.

## Run and pack

```bash
python scripts/exoplanet/auto_graduate_candidates.py \
  --astro-work /path/to/astro-work --stat-root /path/to/stat-val --dry-run

python scripts/exoplanet/pack_replays.py \
  --astro-work /path/to/astro-work --stat-val-runs /path/to/stat-val/runs \
  --out-root /path/to/replay-preview/data --share-pages
```

Remove `--dry-run` to run the batch. The science scripts can contact ExoFOP, MAST, ESA Gaia, the NASA Exoplanet Archive, arXiv, and TRILEGAL. For a single local validation, see `run_stat_validate_task.py --help` and pass `--local-only` with the TIC, sectors, FITS directories, ephemeris, duration, and output root. `--dry-run` shows the intended operation without opening network connections or running the science jobs.

To submit a bounded discovery task, supply the current assignment ID from the project work queue via `--assignment-id` or `MOTIVE_ASSIGNMENT_ID`, and set `MOTIVE_TOKEN` privately. The default origin is `https://motive.md` and can be set with `--motive-origin` or `MOTIVE_ORIGIN`. The runner keeps the source research results locally and prepares a separate Motive evidence file with public input URIs and digests. Motive's structural check and retained reproducibility files support review. See the [project submission guide](../../public/agents/exoplanet-hunting/submission-api.md) for the lease, evidence, and source limits.

Use `--reuse-existing` to keep computed replay arrays while refreshing enrichment. An existing archive requires inputs for every retained run and keeps its files if a rebuild would drop a run or reduce its target count. Use a fresh output directory to pack a subset. `--share-pages` invokes Motive's share-card generator and expects an output directory named `data`. Review the generated files before publishing them.
