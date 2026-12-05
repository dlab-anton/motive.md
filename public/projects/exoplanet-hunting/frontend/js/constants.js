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

/**
 * Physically-inspired blackbody star color from effective temperature Teff (K).
 */
export function starColorFromTeff(teff) {
  const t = Number.isFinite(Number(teff)) && Number(teff) > 0 ? Number(teff) : 3600;
  if (t < 3300) return { hex: '#FF4E2A', rgb: [1.0, 0.306, 0.165], limb: [0.35, 0.32], label: 'LATE-M' };
  if (t < 3850) return { hex: '#FF783A', rgb: [1.0, 0.471, 0.227], limb: [0.32, 0.30], label: 'MID-M' };
  if (t < 5200) return { hex: '#FFC05C', rgb: [1.0, 0.753, 0.361], limb: [0.42, 0.25], label: 'K-DWARF' };
  if (t < 6000) return { hex: '#FFF0C2', rgb: [1.0, 0.941, 0.761], limb: [0.45, 0.22], label: 'G-DWARF' };
  return { hex: '#D6EAFF', rgb: [0.839, 0.918, 1.0], limb: [0.38, 0.24], label: 'F/A-STAR' };
}

export function inferSpectralClass(teff, fallback) {
  if (fallback && String(fallback).trim()) return String(fallback).trim();
  const t = Number(teff);
  if (!Number.isFinite(t) || t <= 0) return '—';
  if (t < 3100) return 'M5V';
  if (t < 3300) return 'M4V';
  if (t < 3550) return 'M3V';
  if (t < 3850) return 'M1V';
  if (t < 4300) return 'K6V';
  if (t < 4800) return 'K3V';
  if (t < 5250) return 'K0V';
  if (t < 5950) return 'G2V';
  return 'F8V';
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
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.floor(rect.width));
  const h = Math.max(1, Math.floor(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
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
