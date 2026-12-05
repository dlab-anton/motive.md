// ============================================================================
// Exoplanet.md — Shared Constants, Color LUTs, TESS QUALITY Bits & Formatters
// ============================================================================

export const PIPELINE_STAGES = [
  { id: 'QUEUE',     label: 'QUEUE',     stepPhase: 'PROPOSE', durationMs: 650,  desc: 'Target queue check & star selection' },
  { id: 'CLAIM',     label: 'CLAIM',     stepPhase: 'PROPOSE', durationMs: 600,  desc: 'Lock target run & worker session' },
  { id: 'INTENT',    label: 'INTENT',    stepPhase: 'PROPOSE', durationMs: 750,  desc: 'Lock immutable scan protocol' },
  { id: 'MAST_DL',   label: 'MAST_DL',   stepPhase: 'SCAN',    durationMs: 950,  desc: 'Fetch single-sector SPOC _lc.fits' },
  { id: 'FITS_HASH', label: 'FITS_HASH', stepPhase: 'SCAN',    durationMs: 750,  desc: 'Verify HDU headers & SHA-256 lock' },
  { id: 'QUALITY',   label: 'QUALITY',   stepPhase: 'SCAN',    durationMs: 800,  desc: 'Mask 16-bit QUALITY flags (Q=0)' },
  { id: 'EDGE_TRIM', label: 'EDGE_TRIM', stepPhase: 'SCAN',    durationMs: 850,  desc: 'Trim 0.35d orbit-gap edges & flares' },
  { id: 'DETREND',   label: 'DETREND',   stepPhase: 'SCAN',    durationMs: 1150, desc: 'Rolling median detrending wipe' },
  { id: 'ROT_PW',    label: 'ROT_PW',    stepPhase: 'SCAN',    durationMs: 900,  desc: 'Lomb-Scargle 0.15-2.5d pre-whitening' },
  { id: 'BLS_SCAN',  label: 'BLS_SCAN',  stepPhase: 'SCAN',    durationMs: 1350, desc: 'Coarse + fine iterative BLS search' },
  { id: 'VET_8GATE', label: 'VET_8GATE', stepPhase: 'VET',     durationMs: 1350, desc: '8-gate vetting matrix & deep-vet' },
  { id: 'REPORT',    label: 'REPORT',    stepPhase: 'REPORT',  durationMs: 1100, desc: 'Classify & emit Exoplanet.md bundle' },
];

export const STAGE_INDEX = Object.fromEntries(PIPELINE_STAGES.map((s, i) => [s.id, i]));

export const QUALITY_BITS = [
  { bit: 'B01', mask: 1,     name: 'Attitude Tweak' },
  { bit: 'B02', mask: 2,     name: 'Safe Mode' },
  { bit: 'B03', mask: 4,     name: 'Coarse Point' },
  { bit: 'B04', mask: 8,     name: 'Earth Point' },
  { bit: 'B05', mask: 16,    name: 'Argabrightening' },
  { bit: 'B06', mask: 32,    name: 'Desat / Momentum Dump' },
  { bit: 'B07', mask: 64,    name: 'Aperture Cosmic Ray' },
  { bit: 'B08', mask: 128,   name: 'Manual Exclude' },
  { bit: 'B09', mask: 256,   name: 'Discontinuity' },
  { bit: 'B10', mask: 512,   name: 'Impulsive Outlier' },
  { bit: 'B11', mask: 1024,  name: 'Collateral Cosmic Ray' },
  { bit: 'B12', mask: 2048,  name: 'Straylight Predicted' },
  { bit: 'B13', mask: 4096,  name: 'Straylight Observed' },
  { bit: 'B14', mask: 8192,  name: 'Planet Search Exclude' },
  { bit: 'B15', mask: 16384, name: 'Bad Calibration Exclude' },
  { bit: 'B16', mask: 32768, name: 'Insufficient Targets' },
];

export const COLORS = {
  obsidian: '#07090D',
  panel: '#0B0F15',
  grid: '#1E2736',
  gridSoft: 'rgba(30, 39, 54, 0.72)',
  ink: '#F1F5F9',
  inkSec: '#B4C0D2',
  muted: '#7C8B9F',
  dim: '#4C5B70',
  green: '#22C55E',
  cyan: '#38BDF8',
  amber: '#F59E0B',
  red: '#EF4444',
  indigo: '#818CF8',
};

export function statusColor(status) {
  const s = String(status || '').toUpperCase();
  if (s === 'PROMISING' || s === 'CANDIDATE' || s === 'PASS' || s === 'CONFIRMED') return COLORS.green;
  if (s === 'MARGINAL' || s === 'INCONCLUSIVE' || s === 'WARN' || s === 'KNOWN_ALIAS') return COLORS.amber;
  if (s === 'FALSE_POSITIVE' || s === 'FALSE-POSITIVE' || s === 'FAIL' || s === 'ERROR') return COLORS.red;
  return COLORS.muted;
}

export function statusCssClass(status) {
  const s = String(status || 'NULL');
  const u = s.toUpperCase();
  if (u === 'PROMISING' || u === 'CANDIDATE' || u === 'PASS' || u === 'CONFIRMED') return 'status-PROMISING';
  if (u === 'MARGINAL' || u === 'INCONCLUSIVE' || u === 'WARN' || u === 'KNOWN_ALIAS') return 'status-MARGINAL';
  if (u === 'FALSE_POSITIVE' || u === 'FALSE-POSITIVE' || u === 'FAIL' || u === 'ERROR') return 'status-FALSE_POSITIVE';
  return 'status-NULL';
}

export function shortStatus(status) {
  const u = String(status || 'NULL').toUpperCase();
  const map = {
    PROMISING: 'PROM',
    CANDIDATE: 'CAND',
    CONFIRMED: 'CONF',
    MARGINAL: 'MARG',
    INCONCLUSIVE: 'INCONC',
    FALSE_POSITIVE: 'FP',
    'FALSE-POSITIVE': 'FP',
    KNOWN_ALIAS: 'ALIAS',
    'NO-SIGNAL': 'NULL',
    'NO-DATA': 'NODATA',
    ERROR: 'ERR',
    NULL: 'NULL',
  };
  return map[u] || u.slice(0, 6);
}

// Continuous CIE D65 Planckian blackbody sRGB anchors (2300 K -> 30000 K)
// + Claret (2017) TESS-band quadratic limb-darkening approximations (u1, u2)
const PLANCK_LUT = [
  { t: 2300,  rgb: [1.000, 0.355, 0.135], limb: [0.22, 0.38] },
  { t: 2800,  rgb: [1.000, 0.478, 0.218], limb: [0.25, 0.35] },
  { t: 3200,  rgb: [1.000, 0.580, 0.315], limb: [0.28, 0.33] },
  { t: 3600,  rgb: [1.000, 0.678, 0.435], limb: [0.32, 0.31] },
  { t: 4100,  rgb: [1.000, 0.772, 0.568], limb: [0.39, 0.27] },
  { t: 4700,  rgb: [1.000, 0.855, 0.710], limb: [0.44, 0.24] },
  { t: 5250,  rgb: [1.000, 0.914, 0.828], limb: [0.45, 0.22] },
  { t: 5772,  rgb: [1.000, 0.961, 0.912], limb: [0.42, 0.23] },
  { t: 6500,  rgb: [0.955, 0.972, 1.000], limb: [0.36, 0.25] },
  { t: 7800,  rgb: [0.835, 0.902, 1.000], limb: [0.29, 0.26] },
  { t: 10500, rgb: [0.710, 0.824, 1.000], limb: [0.22, 0.24] },
  { t: 22000, rgb: [0.596, 0.745, 1.000], limb: [0.16, 0.20] },
];

function rgbToHex(rgb) {
  const toH = (v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0');
  return `#${toH(rgb[0])}${toH(rgb[1])}${toH(rgb[2])}`.toUpperCase();
}

/**
 * Continuous CIE D65 Planckian blackbody star color & TESS-band limb darkening from Teff (K).
 */
export function starColorFromTeff(teff) {
  const t = Number.isFinite(Number(teff)) && Number(teff) > 0 ? clamp(Number(teff), 2100, 35000) : 3600;
  let lo = PLANCK_LUT[0];
  let hi = PLANCK_LUT[PLANCK_LUT.length - 1];
  for (let i = 0; i < PLANCK_LUT.length - 1; i++) {
    if (t >= PLANCK_LUT[i].t && t <= PLANCK_LUT[i + 1].t) {
      lo = PLANCK_LUT[i];
      hi = PLANCK_LUT[i + 1];
      break;
    }
  }
  const f = hi.t > lo.t ? clamp((t - lo.t) / (hi.t - lo.t), 0, 1) : 0;
  const rgb = [
    lo.rgb[0] + (hi.rgb[0] - lo.rgb[0]) * f,
    lo.rgb[1] + (hi.rgb[1] - lo.rgb[1]) * f,
    lo.rgb[2] + (hi.rgb[2] - lo.rgb[2]) * f,
  ];
  const limb = [
    lo.limb[0] + (hi.limb[0] - lo.limb[0]) * f,
    lo.limb[1] + (hi.limb[1] - lo.limb[1]) * f,
  ];
  const label = t < 2900 ? 'ULTRACOOL-M'
    : t < 3400 ? 'LATE-M'
    : t < 3900 ? 'EARLY/MID-M'
    : t < 5250 ? 'K-DWARF'
    : t < 6050 ? 'G-DWARF'
    : t < 7400 ? 'F-STAR'
    : t < 10000 ? 'A-STAR'
    : 'B/O-STAR';
  return { hex: rgbToHex(rgb), rgb, limb, label };
}

/**
 * Evidence-grounded stellar archetype classification from real TESS/TIC headers
 * (Teff, R*, log g, Prot, flares, flags). Never fabricates exotic remnants without evidence.
 */
export function classifyStellarArchetype({ teff, radiusRsun, logg, rotP, flareCount = 0, label = '', edgeCaseFlags = [] } = {}) {
  const t = safeNum(teff, 3600);
  const r = safeNum(radiusRsun, 0.45);
  const g = safeNum(logg, null);
  const pRot = safeNum(rotP, null);
  const text = `${label} ${(edgeCaseFlags || []).join(' ')}`.toUpperCase();

  // 1. Explicit Pulsar / Neutron Star evidence only
  if (/\bPSR\b|PULSAR|NEUTRON/.test(text) || (g !== null && g >= 9.5 && pRot !== null && pRot < 0.02)) {
    return {
      kindId: 5,
      code: 'PULSAR',
      label: 'PULSAR / NEUTRON REMNANT',
      envelope: 'MAGNETOSPHERIC',
      reason: 'Explicit pulsar/compact-remnant signature in target metadata.',
      granScale: 26.0,
      granContrast: 0.35,
      limbRedden: 0.08,
      jetStrength: 1.0,
    };
  }
  // 2. White Dwarf / Degenerate Compact Star
  if ((g !== null && g >= 6.8) || (t >= 8000 && r <= 0.08)) {
    return {
      kindId: 4,
      code: 'WHITE_DWARF',
      label: 'WHITE DWARF',
      envelope: 'DEGENERATE',
      reason: `High surface gravity (log g=${g !== null ? g.toFixed(2) : '>7'}) and compact radius (${r.toFixed(3)} R☉).`,
      granScale: 28.0,
      granContrast: 0.30,
      limbRedden: 0.12,
      jetStrength: 0.0,
    };
  }
  // 3. Evolved Red / Orange Giant or Subgiant (low log g or large R*)
  if (((g !== null && g < 3.65) || r > 2.6) && t < 5600) {
    return {
      kindId: 3,
      code: 'RED_GIANT',
      label: t < 4100 ? 'RED GIANT (CONVECTIVE)' : 'ORANGE GIANT / SUBGIANT',
      envelope: 'SUPERGRANULAR',
      reason: `Low surface gravity${g !== null ? ` (log g=${g.toFixed(2)})` : ''} and expanded radius (${r.toFixed(2)} R☉) produce colossal convective supergranules.`,
      granScale: 5.4,
      granContrast: 1.28,
      limbRedden: 0.92,
      jetStrength: 0.0,
    };
  }
  // 4. Hot F / A / B Main-Sequence Star (Radiative outer envelope!)
  if (t >= 6150) {
    return {
      kindId: 2,
      code: 'HOT_RADIATIVE',
      label: t >= 9800 ? 'HOT B-STAR (RADIATIVE)' : t >= 7400 ? 'HOT A-STAR (RADIATIVE)' : 'F-TYPE STAR (RADIATIVE)',
      envelope: 'RADIATIVE',
      reason: `High Teff (${Math.round(t)} K) creates a smooth radiative envelope with faint ripples, crisp blue-white limb, and polar gravity brightening.`,
      granScale: 23.0,
      granContrast: 0.42,
      limbRedden: 0.18,
      jetStrength: 0.0,
    };
  }
  // 5. Solar-Type G-Dwarf
  if (t >= 5250) {
    return {
      kindId: 1,
      code: 'SOLAR_G',
      label: 'SOLAR-TYPE G-DWARF',
      envelope: 'SOLAR CONVECTIVE',
      reason: `Sun-like Teff (${Math.round(t)} K) with fine convective granulation and balanced corona.`,
      granScale: 16.0,
      granContrast: 0.95,
      limbRedden: 0.52,
      jetStrength: 0.0,
    };
  }
  // 6. Orange K-Dwarf
  if (t >= 3900) {
    return {
      kindId: 1,
      code: 'COOL_K',
      label: 'ORANGE K-DWARF',
      envelope: 'DEEP CONVECTIVE',
      reason: `Cooler K-dwarf photosphere (${Math.round(t)} K) with warm amber blackbody spectrum and active faculae.`,
      granScale: 12.6,
      granContrast: 1.05,
      limbRedden: 0.68,
      jetStrength: 0.0,
    };
  }
  // 7. Cool Red M-Dwarf (Fully / Deeply Convective)
  return {
    kindId: 0,
    code: 'COOL_M_DWARF',
    label: t < 3100 ? 'ULTRACOOL M-DWARF' : flareCount > 1 ? 'ACTIVE FLARE M-DWARF' : 'RED M-DWARF (CONVECTIVE)',
    envelope: 'FULLY CONVECTIVE',
    reason: `Cool M-dwarf (${Math.round(t)} K, ${r.toFixed(2)} R☉) with deep convective cells, magnetic starspot belts, and crimson H-alpha prominences.`,
    granScale: 8.8,
    granContrast: 1.18,
    limbRedden: 0.85,
    jetStrength: 0.0,
  };
}

export function inferSpectralClass(teff, fallback) {
  if (fallback && String(fallback).trim()) return String(fallback).trim();
  const t = Number(teff);
  if (!Number.isFinite(t) || t <= 0) return '—';
  if (t < 2900) return 'M6V';
  if (t < 3100) return 'M5V';
  if (t < 3300) return 'M4V';
  if (t < 3550) return 'M3V';
  if (t < 3850) return 'M1V';
  if (t < 4300) return 'K6V';
  if (t < 4800) return 'K3V';
  if (t < 5250) return 'K0V';
  if (t < 5650) return 'G6V';
  if (t < 6050) return 'G2V';
  if (t < 6800) return 'F5V';
  if (t < 7500) return 'F0V';
  if (t < 9800) return 'A3V';
  return 'B8V';
}

export function safeNum(val, fallback = null) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function fmtNum(val, digits = 2, suffix = '') {
  const n = safeNum(val, null);
  if (n === null) return '—';
  return `${n.toFixed(digits)}${suffix}`;
}

export function fmtInt(val) {
  const n = safeNum(val, null);
  if (n === null) return '—';
  return Math.round(n).toLocaleString('en-US');
}

export function fmtPpm(val) {
  const n = safeNum(val, null);
  if (n === null) return '—';
  if (Math.abs(n) >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return `${Math.round(n)}`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function setupHiDPICanvas(canvas) {
  if (!canvas) return null;
  // Measure the parent container (when available) so updating canvas.width/height
  // can NEVER trigger an infinite resize feedback loop on auto-height mobile layouts.
  const host = canvas.parentElement || canvas;
  const rect = host.getBoundingClientRect();
  const w = clamp(Math.floor(rect.width), 1, 2600);
  const h = clamp(Math.floor(rect.height), 1, 2200);
  if (rect.width < 2 || rect.height < 2) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pw = Math.floor(w * dpr);
  const ph = Math.floor(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h, dpr };
}

export function edgeFlagSeverity(flag) {
  const u = String(flag || '').toUpperCase();
  if (u.includes('FAIL') || u.includes('EB') || u.includes('CENTROID') || u.includes('HOLDOUT') || u.includes('RAMP') || u.includes('FP')) {
    return 'flag-red';
  }
  if (u.includes('SIBLING') || u.includes('MULTI') || u.includes('EXT') || u.includes('DEEP')) {
    return 'flag-cyan';
  }
  return '';
}

export function getBestPass(target, selectedPassIdx = null) {
  const passes = Array.isArray(target?.passes) ? target.passes : [];
  if (passes.length === 0) return null;
  if (selectedPassIdx !== null && selectedPassIdx >= 0 && selectedPassIdx < passes.length) {
    return passes[selectedPassIdx];
  }
  // Prefer CANDIDATE > PROMISING > MARGINAL > highest SNR
  const rank = { CONFIRMED: 6, CANDIDATE: 5, PROMISING: 4, MARGINAL: 3, KNOWN_ALIAS: 2, FALSE_POSITIVE: 1, NULL: 0 };
  let best = passes[0];
  let bestScore = -1;
  for (const p of passes) {
    const sc = (rank[String(p.status || '').toUpperCase()] ?? 0) * 1000 + (safeNum(p.snr, 0) || 0);
    if (sc > bestScore) {
      bestScore = sc;
      best = p;
    }
  }
  return best;
}

export async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  } catch (_) {
    return false;
  }
}
