#!/usr/bin/env python3
"""Generate public replay URLs and 1200x630 Open Graph preview cards."""
from __future__ import annotations

import argparse
import html
import json
import math
import re
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlencode, urlsplit

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError as exc:
    raise SystemExit("Install Pillow to generate replay share cards: python3 -m pip install Pillow") from exc

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_WEB_DIR = REPO_ROOT / "public/projects/exoplanet-hunting/frontend"
PRODUCTION_BASE_URL = "https://motive.md/projects/exoplanet-hunting/frontend/"

FONT_CANDIDATES_BOLD = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
FONT_CANDIDATES_REG = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]

STATUS_COLORS = {
    "CANDIDATE": ((0, 255, 157), "#00FF9D"),
    "PROMISING": ((0, 255, 157), "#00FF9D"),
    "MARGINAL": ((255, 176, 0), "#FFB000"),
    "INCONCLUSIVE": ((255, 176, 0), "#FFB000"),
    "FALSE_POSITIVE": ((255, 59, 92), "#FF3B5C"),
    "NULL": ((136, 153, 178), "#8899B2"),
    "KNOWN_ALIAS": ((0, 229, 255), "#00E5FF"),
}


def _load_font(size: int, bold: bool = False):
    for path in (FONT_CANDIDATES_BOLD if bold else FONT_CANDIDATES_REG):
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                pass
    return ImageFont.load_default()


def _status_rgb(status: str) -> tuple[int, int, int]:
    return STATUS_COLORS.get(str(status or "").upper(), ((0, 229, 255), "#00E5FF"))[0]


def _pick_headline_target(run_obj: dict[str, Any]) -> dict[str, Any] | None:
    targets = run_obj.get("targets") or []
    if not targets:
        return None
    order = {"CANDIDATE": 5, "PROMISING": 4, "MARGINAL": 3, "INCONCLUSIVE": 2, "FALSE_POSITIVE": 1, "NULL": 0}

    def key(t: dict[str, Any]):
        st = str(t.get("status") or "").upper()
        p0 = (t.get("passes") or [{}])[0]
        snr = float(p0.get("snr") or 0.0)
        return (order.get(st, 0), snr)

    return sorted(targets, key=key, reverse=True)[0]


def _extract_pretty_slug(run_obj: dict[str, Any], target: dict[str, Any]) -> str | None:
    """Derive a clean human slug like 'toi-6621' or 'hd-95338' for single-target runs / top discoveries."""
    text = " ".join(
        str(x or "")
        for x in (target.get("label"), run_obj.get("title"), run_obj.get("runId"))
    )
    m = re.search(r"\bTOI[-_\s]?(\d{2,5})\b", text, re.IGNORECASE)
    if m:
        return f"toi-{m.group(1)}"
    m = re.search(r"\b(?:HD|GJ|WASP|KELT|HAT-P)[-_\s]?(\d+[A-Za-z]?)\b", text, re.IGNORECASE)
    if m:
        prefix = re.match(r"([A-Za-z-]+)", m.group(0)).group(1).lower().rstrip("-")
        return f"{prefix}-{m.group(1).lower()}"
    tic = str(target.get("ticId") or "").strip()
    if tic.isdigit():
        return f"tic-{tic}"
    return None


def _run_priority_for_slug(run_obj: dict[str, Any], target: dict[str, Any]) -> tuple[int, int, int, int, float]:
    rid = str(run_obj.get("runId") or "")
    st = str(target.get("status") or "").upper()
    targets = run_obj.get("targets") or []
    is_single = 1 if len(targets) == 1 else 0
    st_rank = {"CANDIDATE": 5, "PROMISING": 4, "INCONCLUSIVE": 3, "MARGINAL": 2, "FALSE_POSITIVE": 1, "NULL": 0}.get(st, 0)
    kind_rank = 3 if "holdout" in rid else (2 if ("vet_" in rid or "dv" in rid or "t1_" in rid or "t2c_" in rid) else 1)
    p0 = (target.get("passes") or [{}])[0]
    snr = float(p0.get("snr") or 0.0)
    return (is_single, kind_rank, st_rank, int(run_obj.get("order") or 0), snr)


def _fmt(val: Any, dec: int = 2, suffix: str = "") -> str:
    try:
        v = float(val)
        if not math.isfinite(v):
            return "—"
        return f"{v:.{dec}f}{suffix}"
    except Exception:
        return "—"


def render_og_card_png(
    out_png: Path,
    run_obj: dict[str, Any],
    target: dict[str, Any] | None,
    share_path: str,
) -> None:
    W, H = 1200, 630
    bg = (7, 11, 18)
    panel_bg = (12, 18, 29)
    border = (29, 43, 66)
    ink = (232, 240, 250)
    muted = (126, 146, 174)
    cyan = (0, 229, 255)

    status = str((target or {}).get("status") or "REPLAY").upper()
    accent = _status_rgb(status)

    img = Image.new("RGB", (W, H), bg)
    draw = ImageDraw.Draw(img)

    # Subtle background grid
    for gx in range(0, W, 60):
        draw.line([(gx, 0), (gx, H)], fill=(12, 19, 31), width=1)
    for gy in range(0, H, 60):
        draw.line([(0, gy), (W, gy)], fill=(12, 19, 31), width=1)

    # Top accent strip & outer frame
    draw.rectangle([0, 0, W, 6], fill=accent)
    draw.rectangle([24, 22, W - 24, H - 22], outline=border, width=2)

    f_eyebrow = _load_font(15, bold=True)
    f_title = _load_font(34, bold=True)
    f_sub = _load_font(17, bold=False)
    f_badge = _load_font(18, bold=True)
    f_kpi_lbl = _load_font(13, bold=True)
    f_kpi_val = _load_font(24, bold=True)
    f_small = _load_font(14, bold=False)

    # Eyebrow + status badge
    draw.text((48, 42), "MOTIVE.MD / EXOPLANET-HUNTING  ·  NASA TESS REPLAY  ·  PHOTOMETRY ONLY", fill=cyan, font=f_eyebrow)
    badge_txt = status.replace("_", " ")
    bbox = draw.textbbox((0, 0), badge_txt, font=f_badge)
    bw = (bbox[2] - bbox[0]) + 28
    bh = 34
    bx1 = W - 48
    bx0 = bx1 - bw
    draw.rectangle([bx0, 36, bx1, 36 + bh], fill=(int(accent[0] * 0.16), int(accent[1] * 0.16), int(accent[2] * 0.16)), outline=accent, width=2)
    draw.text((bx0 + 14, 43), badge_txt, fill=accent, font=f_badge)

    # Main Title & Subtitle
    t_label = str((target or {}).get("label") or run_obj.get("title") or run_obj.get("runId") or "TESS Replay")
    tic_id = str((target or {}).get("ticId") or "")
    if tic_id and tic_id not in t_label:
        headline = f"{t_label}  (TIC {tic_id})"
    else:
        headline = t_label
    if len(headline) > 44:
        headline = headline[:41] + "..."
    draw.text((48, 76), headline, fill=ink, font=f_title)

    subtitle = str(run_obj.get("subtitle") or run_obj.get("title") or "")
    if len(subtitle) > 96:
        subtitle = subtitle[:93] + "..."
    draw.text((48, 122), subtitle, fill=muted, font=f_sub)

    # Metrics from best pass
    p0 = ((target or {}).get("passes") or [{}])[0] if target else {}
    star = (target or {}).get("star") or {}
    phys = (p0.get("vetting") or {}).get("physical") or {}

    per_s = _fmt(p0.get("periodDays"), 4, " d")
    dep_s = _fmt(p0.get("depthPpm"), 0, " ppm")
    snr_s = _fmt(p0.get("snr"), 2, "σ")
    rp_val = phys.get("rpRearth")
    if rp_val is None and p0.get("depthPpm") and star.get("radiusRsun"):
        try:
            rp_val = math.sqrt(float(p0["depthPpm"]) * 1e-6) * float(star["radiusRsun"]) * 109.076
        except Exception:
            rp_val = None
    rp_s = _fmt(rp_val, 2, " R⊕")

    kpis = [
        ("ORBITAL PERIOD", per_s, cyan),
        ("TRANSIT DEPTH", dep_s, ink),
        ("SIGNAL SNR", snr_s, accent),
        ("EST. RADIUS", rp_s, (255, 209, 102)),
    ]
    kx = 48
    ky = 162
    kw = 264
    kh = 78
    gap = 16
    for lbl, val, col in kpis:
        draw.rectangle([kx, ky, kx + kw, ky + kh], fill=panel_bg, outline=border, width=1)
        draw.text((kx + 14, ky + 12), lbl, fill=muted, font=f_kpi_lbl)
        draw.text((kx + 14, ky + 36), val, fill=col, font=f_kpi_val)
        kx += kw + gap

    # Phase-folded TESS Transit Plot Box
    px0, py0, px1, py1 = 48, 258, W - 48, 550
    draw.rectangle([px0, py0, px1, py1], fill=panel_bg, outline=border, width=1)
    draw.text((px0 + 14, py0 + 10), "PHASE-FOLDED NASA TESS PHOTOMETRY (PDCSAP)", fill=cyan, font=f_kpi_lbl)

    pf = p0.get("phaseFold") or {}
    xs = pf.get("phase") or []
    ys = pf.get("fluxPpm") or []
    pts = []
    for x, y in zip(xs, ys):
        try:
            xf, yf = float(x), float(y)
            if math.isfinite(xf) and math.isfinite(yf):
                pts.append((xf, yf))
        except Exception:
            pass

    plot_l, plot_t, plot_r, plot_b = px0 + 70, py0 + 38, px1 - 28, py1 - 30
    if len(pts) >= 4:
        pts.sort(key=lambda t: t[0])
        xmin = min(p[0] for p in pts)
        xmax = max(p[0] for p in pts)
        if xmax <= xmin:
            xmin, xmax = -0.1, 0.1
        yvals = [p[1] for p in pts]
        ymin = min(min(yvals), -(float(p0.get("depthPpm") or 200.0) * 1.25))
        ymax = max(max(yvals), abs(ymin) * 0.35, 150.0)
        yrng = max(ymax - ymin, 100.0)
        ymin -= yrng * 0.12
        ymax += yrng * 0.12

        def sx(xv: float) -> float:
            return plot_l + (xv - xmin) / (xmax - xmin) * (plot_r - plot_l)

        def sy(yv: float) -> float:
            return plot_b - (yv - ymin) / (ymax - ymin) * (plot_b - plot_t)

        # Shaded transit window around phase 0
        per_d = float(p0.get("periodDays") or 0.0)
        dur_h = float(p0.get("durationHours") or 0.0)
        if per_d > 0 and dur_h > 0:
            half_ph = (dur_h / 24.0) / per_d * 0.5
            tx0 = max(plot_l, sx(-half_ph))
            tx1 = min(plot_r, sx(half_ph))
            if tx1 > tx0:
                draw.rectangle([tx0, plot_t, tx1, plot_b], fill=(16, 34, 44))

        # Baseline 0 ppm & depth reference line
        y0_px = sy(0.0)
        if plot_t <= y0_px <= plot_b:
            for dx in range(int(plot_l), int(plot_r), 14):
                draw.line([(dx, y0_px), (min(dx + 7, int(plot_r)), y0_px)], fill=(65, 86, 114), width=1)
            draw.text((px0 + 12, y0_px - 7), "0 ppm", fill=muted, font=f_small)

        dep_val = float(p0.get("depthPpm") or 0.0)
        if dep_val > 0:
            yd_px = sy(-dep_val)
            if plot_t <= yd_px <= plot_b:
                draw.line([(plot_l, yd_px), (plot_r, yd_px)], fill=(int(accent[0] * 0.45), int(accent[1] * 0.45), int(accent[2] * 0.45)), width=1)
                draw.text((px0 + 8, yd_px - 7), f"-{int(round(dep_val))}", fill=accent, font=f_small)

        # Plot polyline + crisp dots
        screen_pts = [(sx(x), sy(y)) for x, y in pts]
        draw.line(screen_pts, fill=accent, width=3)
        for px, py in screen_pts:
            draw.ellipse([px - 3, py - 3, px + 3, py + 3], fill=ink, outline=accent)

        draw.text((plot_l, plot_b + 6), f"PHASE {xmin:+.3f}", fill=muted, font=f_small)
        mid_x = sx(0.0)
        if plot_l + 60 < mid_x < plot_r - 60:
            draw.text((mid_x - 36, plot_b + 6), "TRANSIT 0", fill=accent, font=f_small)
        draw.text((plot_r - 104, plot_b + 6), f"PHASE {xmax:+.3f}", fill=muted, font=f_small)
    else:
        draw.text((plot_l + 180, (plot_t + plot_b) // 2 - 10), "MULTI-STAR COHORT REPLAY — OPEN CONSOLE TO INSPECT ALL TARGETS", fill=muted, font=f_sub)

    # Footer metadata strip
    secs = [str(s.get("sector")) for s in ((target or {}).get("sectors") or []) if s.get("sector") is not None]
    sec_str = f"SECTORS {','.join(secs[:8])}" + ("..." if len(secs) > 8 else "") if secs else f"{len(run_obj.get('targets') or [])} TARGETS"
    sp = star.get("spectralClass") or ""
    teff = f"{int(round(float(star['teff'])))}K" if star.get("teff") else ""
    srad = f"{float(star['radiusRsun']):.2f}R☉" if star.get("radiusRsun") else ""
    host_str = " · ".join(x for x in (sp, teff, srad) if x)
    foot_left = "  |  ".join(x for x in (sec_str, host_str, str(run_obj.get("runId") or "")) if x)
    draw.text((48, H - 56), foot_left[:92], fill=muted, font=f_small)
    draw.text((W - 48 - 250, H - 56), f"/{share_path}".rjust(30), fill=cyan, font=f_small)

    out_png.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_png, format="PNG", optimize=True)


def _build_share_html(
    *,
    title: str,
    description: str,
    run_id: str,
    tic_id: str | None,
    share_path: str,
    base_url: str,
) -> str:
    dest_params = {"run": run_id}
    if tic_id:
        dest_params["tic"] = tic_id
    dest_path = urlsplit(base_url).path or "/"
    replay_url = html.escape(f"{dest_path}?{urlencode(dest_params)}")
    share_url = html.escape(base_url + share_path)
    image_url = html.escape(base_url + share_path + "card.png")
    esc_title = html.escape(title)
    esc_desc = html.escape(description)

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{esc_title}</title>
  <meta name="description" content="{esc_desc}" />
  <link rel="canonical" href="{share_url}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Exoplanet.md · Motive.md" />
  <meta property="og:url" content="{share_url}" />
  <meta property="og:title" content="{esc_title}" />
  <meta property="og:description" content="{esc_desc}" />
  <meta property="og:image" content="{image_url}" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="{esc_title}" />
  <meta name="twitter:description" content="{esc_desc}" />
  <meta name="twitter:image" content="{image_url}" />
  <style>
    body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#070B12;color:#E8F0FA;font-family:"JetBrains Mono",ui-monospace,monospace;padding:24px}}
    .card{{max-width:640px;border:1px solid #1D2B42;background:#0C121D;padding:24px;border-top:3px solid #00E5FF}}
    h1{{margin:0 0 10px;font-size:18px;color:#00FF9D}}
    p{{margin:0 0 16px;font-size:13px;line-height:1.5;color:#9BB0CC}}
    a{{display:inline-block;padding:8px 14px;border:1px solid #00E5FF;color:#00E5FF;text-decoration:none;font-size:12px;font-weight:700}}
    a:hover{{background:rgba(0,229,255,.12)}}
  </style>
</head>
<body>
  <main class="card">
    <h1>{esc_title}</h1>
    <p>{esc_desc}</p>
    <a id="replay-link" href="{replay_url}">OPEN INTERACTIVE TESS REPLAY CONSOLE ↗</a>
  </main>
  <script>
    const page = new URL(window.location.href);
    if (!page.pathname.endsWith('/') && !page.pathname.endsWith('/index.html')) {{
      page.pathname += '/';
    }}
    const destination = new URL('../../', page);
    const replayLink = new URL(document.getElementById('replay-link').href);
    destination.search = replayLink.search;
    for (const name of ['tic', 'view', 'mode', 'stage', 'play', 'speed', 'dossier', 'atmos']) {{
      if (page.searchParams.has(name)) destination.searchParams.set(name, page.searchParams.get(name));
    }}
    window.location.replace(destination);
  </script>
</body>
</html>
"""


def _compose_meta_text(run_obj: dict[str, Any], target: dict[str, Any] | None) -> tuple[str, str]:
    rid = str(run_obj.get("runId") or "replay")
    targets = run_obj.get("targets") or []
    if target and len(targets) == 1:
        label = str(target.get("label") or f"TIC {target.get('ticId')}")
        status = str(target.get("status") or "REPLAY").upper().replace("_", " ")
        p0 = (target.get("passes") or [{}])[0]
        per = _fmt(p0.get("periodDays"), 4, "d")
        dep = _fmt(p0.get("depthPpm"), 0, " ppm")
        snr = _fmt(p0.get("snr"), 1, "σ")
        phys = (p0.get("vetting") or {}).get("physical") or {}
        rp = _fmt(phys.get("rpRearth"), 2, " R⊕") if phys.get("rpRearth") else ""
        title = f"{label} ({status}) — Exoplanet.md NASA TESS Replay"
        bits = [f"P={per}", f"depth={dep}", f"SNR={snr}"]
        if rp:
            bits.append(f"R_p≈{rp}")
        sub = str(run_obj.get("subtitle") or "")
        desc = f"{', '.join(bits)}. {sub} Interactive TESS light curve, TPF & 3D replay (photometry only, unconfirmed).".strip()
        return title, desc

    title = f"{run_obj.get('title') or rid} — Exoplanet.md NASA TESS Replay"
    hi = str(run_obj.get("motive", {}).get("summary") or run_obj.get("subtitle") or "")
    desc = f"{len(targets)} NASA TESS stars analyzed in {rid}. {hi}".strip()
    return title, desc


def generate_share_pages(
    web_dir: Path = DEFAULT_WEB_DIR,
    base_url: str = PRODUCTION_BASE_URL,
) -> dict[str, Any]:
    parts = urlsplit(base_url)
    if parts.scheme not in ("https", "http") or not parts.hostname or parts.query or parts.fragment:
        raise ValueError("The public console base URL must be an absolute HTTP or HTTPS URL without a query or fragment")
    base_url = base_url.rstrip("/") + "/"
    t0 = time.time()
    data_dir = web_dir / "data"
    manifest_path = data_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    runs_meta = manifest.get("runs") or []
    share_root = web_dir / "r"
    share_root.mkdir(parents=True, exist_ok=True)

    # Track best run per TIC and richest human slug per TIC
    tic_to_slug: dict[str, str] = {}
    best_by_tic: dict[str, tuple[tuple[int, int, int, int, float], dict[str, Any], dict[str, Any]]] = {}
    pages_built = 0

    for meta in runs_meta:
        rid = str(meta.get("runId") or "").strip()
        if not re.fullmatch(r"[a-z0-9_-]+", rid):
            raise ValueError(f"Invalid replay run ID: {rid!r}")
        rel_file = str(meta.get("file") or f"data/runs/{rid}.json")
        run_path = web_dir / rel_file
        run_obj = json.loads(run_path.read_text(encoding="utf-8"))
        if run_obj.get("runId") != rid:
            raise ValueError(f"{run_path} does not contain replay {rid!r}")
        targets = run_obj.get("targets") or []
        headline_target = _pick_headline_target(run_obj)

        run_share_path = f"r/{rid}/"
        meta["sharePath"] = run_share_path
        out_dir = share_root / rid
        out_dir.mkdir(parents=True, exist_ok=True)

        render_og_card_png(out_dir / "card.png", run_obj, headline_target, run_share_path)

        title, desc = _compose_meta_text(run_obj, headline_target)
        default_tic = str(headline_target.get("ticId")) if (headline_target and len(targets) == 1) else None
        html_str = _build_share_html(
            title=title,
            description=desc,
            run_id=rid,
            tic_id=default_tic,
            share_path=run_share_path,
            base_url=base_url,
        )
        (out_dir / "index.html").write_text(html_str, encoding="utf-8")
        pages_built += 1

        # Track pretty slug aliases for single-target runs & standout CANDIDATE/PROMISING hits
        for tgt in targets:
            tic_id = str(tgt.get("ticId") or "").strip()
            if not tic_id:
                continue
            cand_slug = _extract_pretty_slug(run_obj, tgt)
            if cand_slug and (tic_id not in tic_to_slug or (tic_to_slug[tic_id].startswith("tic-") and not cand_slug.startswith("tic-"))):
                tic_to_slug[tic_id] = cand_slug

            st = str(tgt.get("status") or "").upper()
            if len(targets) == 1 or st in ("CANDIDATE", "PROMISING"):
                prio = _run_priority_for_slug(run_obj, tgt)
                prev = best_by_tic.get(tic_id)
                if prev is None or prio > prev[0]:
                    best_by_tic[tic_id] = (prio, run_obj, tgt)

    best_by_slug: dict[str, tuple[tuple[int, int, int, int, float], dict[str, Any], dict[str, Any]]] = {}
    for tic_id, (prio, run_obj, tgt) in best_by_tic.items():
        slug = tic_to_slug.get(tic_id) or f"tic-{tic_id}"
        if slug == str(run_obj.get("runId") or "").lower():
            continue
        prev = best_by_slug.get(slug)
        if prev is None or prio > prev[0]:
            best_by_slug[slug] = (prio, run_obj, tgt)

    # Emit pretty slug pages (e.g. web/r/toi-6621/index.html + card.png)
    discovery_slugs: dict[str, dict[str, str]] = {}
    for slug, (_, run_obj, tgt) in sorted(best_by_slug.items()):
        rid = str(run_obj.get("runId") or "")
        tic_id = str(tgt.get("ticId") or "")
        slug_path = f"r/{slug}/"
        out_dir = share_root / slug
        out_dir.mkdir(parents=True, exist_ok=True)

        render_og_card_png(out_dir / "card.png", run_obj, tgt, slug_path)

        # Compose single-target card title/desc even if source run was a cohort scan
        single_proxy = dict(run_obj, targets=[tgt])
        title, desc = _compose_meta_text(single_proxy, tgt)
        html_str = _build_share_html(
            title=title,
            description=desc,
            run_id=rid,
            tic_id=tic_id,
            share_path=slug_path,
            base_url=base_url,
        )
        (out_dir / "index.html").write_text(html_str, encoding="utf-8")
        pages_built += 1

        if tic_id:
            discovery_slugs[tic_id] = {
                "slug": slug,
                "runId": rid,
                "path": slug_path,
            }

    manifest["discoverySlugs"] = discovery_slugs
    manifest_path.write_text(json.dumps(manifest, indent=2, allow_nan=False) + "\n", encoding="utf-8")

    elapsed = time.time() - t0
    summary = {
        "runs": len(runs_meta),
        "prettySlugs": len(best_by_slug),
        "pagesBuilt": pages_built,
        "cardsBuilt": pages_built,
        "elapsedSec": round(elapsed, 2),
    }
    print(
        f"[SHARE] Built {pages_built} share pages ({len(runs_meta)} runs + {len(best_by_slug)} pretty slugs) "
        f"and {pages_built} PNG OG cards in {elapsed:.2f}s"
    )
    return summary


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--web-dir", type=Path, default=DEFAULT_WEB_DIR, help="Path to web root directory")
    ap.add_argument("--base-url", default=PRODUCTION_BASE_URL, help="Public console URL used for share metadata")
    args = ap.parse_args()
    generate_share_pages(web_dir=args.web_dir, base_url=args.base_url)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
