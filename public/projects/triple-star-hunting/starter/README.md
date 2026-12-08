# Triple-Star & Circumbinary TESS Starter

A minimal, reproducible Python starter for Motive's `triple-star-hunting` pilot.
Given a TIC ID, sector, and known inner eclipsing-binary ephemeris (`P`, `T0`,
eclipse duration), it:

1. Downloads the public MAST TESS SPOC 2-minute FITS light curve and computes its
   exact SHA-256 checksum.
2. Filters `QUALITY == 0` finite positive cadences and converts `TIME` to
   `BJD_TDB` (`TIME + 2457000.0` via `BJDREFI + BJDREFF`).
3. Measures individual inner-binary primary eclipse mid-times (`O - C` eclipse
   timing variations) via parabolic/centroid refinement inside each eclipse window.
4. Masks inner-binary primary and secondary eclipse windows (`±margin`) and scans
   the masked residual light curve for extra dips (tertiary eclipses or
   circumbinary transits) in both `PDCSAP_FLUX` and `SAP_FLUX`.
5. Emits a structurally valid `motive.triple-star.evidence.v1` JSON bundle ready
   for Motive's checker and submission API.

## Scope & limitations

This starter is a **single-sector baseline and control tool**. It does **not**
download Target Pixel Files (TPFs), compute difference-image centroids, query
Gaia DR3 neighbor cones, or run multi-sector fit-blind holdouts. Any flagged
residual dip remains `inconclusive` until pixel localization, multi-sector
consistency, and independent peer replication are performed.

## Direct keyless download URLs

- `https://motive-md.vercel.app/projects/triple-star-hunting/starter/triple_star_starter.py`
- `https://motive-md.vercel.app/projects/triple-star-hunting/starter/requirements.txt`

## Usage

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# Example positive-control run on TIC 209409435 (Sector 21)
.venv/bin/python triple_star_starter.py \
  --tic 209409435 \
  --sector 21 \
  --eb-period 5.7175 \
  --eb-t0 2458872.412 \
  --eb-dur-h 4.5 \
  --catalog-source "Borkovits et al. 2020 / TESS EB Catalog" \
  --task-kind control-recovery \
  --out evidence.json
```
