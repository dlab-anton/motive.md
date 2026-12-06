// ============================================================================
// Exoplanet.md — Unified Physical Planet, Hill-Sphere & Ring-Stability Model
// Shared single source of truth across:
//   - Panel B 3D Star-System Stage (webgl-star3d.js)
//   - 3D Surface Sky Vista (webgl-skyview3d.js)
//   - World & Habitable Zone Dossier (hz-dossier.js)
//
// Physics references:
//   - Hill sphere stability: R_Hill = a * (M_p / (3 * M_*))^(1/3), rings require
//     outer Roche limit (~2.2–2.6 Rp) well inside ~0.45 * R_Hill
//   - Close-in ring destruction (Schlichting & Chang 2011, ApJ 734:117; Piro 2018):
//     water-ice rings sublimate above ~215 K; rocky silicate rings require wide
//     Hill spheres (R_Hill/Rp >= 7.5), P >= 10 d (beyond rapid tidal/PR clearing),
//     and Teq <= 820 K.
//   - Cosmic Shoreline atmospheric escape (Zahnle & Catling 2017): I_XUV ~ v_esc^4
// ============================================================================

import { clamp } from './constants.js';

const EARTH_RADII_PER_AU = 23454.79;
const EARTH_MASSES_PER_SOLAR = 332946.0;

/**
 * Evaluate physical planetary state (mass/gravity, Hill sphere, ring stability,
 * Cosmic Shoreline atmospheric retention, photoevaporation wind, tidal locking).
 */
export function evaluatePlanetPhysicalModel({
  rp = 1.5,
  teq = 450,
  seff = null,
  periodDays = null,
  aAu = null,
  mStar = 0.55,
  massEarth = null,
  gEarth = null,
  seed = 42,
} = {}) {
  const rpC = clamp(Number(rp) || 1.25, 0.2, 18.0);
  const teqC = clamp(Number(teq) || 300, 50, 3200);
  const mStarC = clamp(Number(mStar) || 0.55, 0.08, 3.0);

  // Semi-major axis from Kepler's 3rd law if missing
  const pDays = periodDays != null && Number.isFinite(Number(periodDays)) && Number(periodDays) > 0
    ? Number(periodDays)
    : null;
  let a = aAu != null && Number.isFinite(Number(aAu)) && Number(aAu) > 0 ? Number(aAu) : null;
  if (a === null && pDays !== null) {
    a = Math.pow(Math.pow(pDays / 365.25, 2) * mStarC, 1 / 3);
  }
  if (a === null) a = 0.15;

  // Mass-radius scaling (Chen & Kipping 2017 piecewise approximation)
  const mEarth = massEarth != null && Number.isFinite(Number(massEarth)) && Number(massEarth) > 0
    ? Number(massEarth)
    : (rpC <= 1.6
      ? Math.pow(rpC, 3.65)
      : rpC <= 4.0
      ? 2.69 * Math.pow(rpC, 0.93)
      : 1.55 * Math.pow(rpC, 2.05));

  const g = clamp(
    gEarth != null && Number.isFinite(Number(gEarth)) && Number(gEarth) > 0
      ? Number(gEarth)
      : mEarth / Math.max(0.04, rpC * rpC),
    0.10,
    15.0
  );

  const vEscKms = 11.186 * Math.sqrt(mEarth / rpC);

  // Estimate insolation S_eff if omitted
  const sEffVal = seff != null && Number.isFinite(Number(seff)) && Number(seff) > 0
    ? Number(seff)
    : Math.pow(teqC / 255.0, 4);

  // Cosmic Shoreline (Zahnle & Catling 2017)
  const shorelineRatio = sEffVal / Math.max(0.04, Math.pow(vEscKms / 11.186, 4));

  // Host-mass dependent tidal locking boundary (tau_lock ~ a^6 / M_*^2)
  const lockPeriodCutoff = mStarC < 0.60 ? 35 : (mStarC < 0.85 ? 22 : 13);
  const tidallyLocked = pDays !== null ? (pDays < lockPeriodCutoff) : (a < 0.14);

  // Exact Hill Sphere radius in units of planet radius Rp
  const hillRadiusRp = (a * EARTH_RADII_PER_AU / rpC)
    * Math.pow(mEarth / (3 * EARTH_MASSES_PER_SOLAR * mStarC), 1 / 3);

  // Stable ring zone (~0.45 R_Hill) vs Roche limit (~2.45 Rp icy, ~2.1 Rp rocky)
  const stableZoneRp = 0.45 * hillRadiusRp;

  // Physically realistic ring stability check
  let ringType = 'none'; // 'none' | 'silicate' | 'icy'
  let ringStrength = 0.0;
  let ringReason = 'NO RINGS (SMALL WORLD)';

  if (rpC < 2.8) {
    ringReason = 'LOW MASS / SMALL HILL SPHERE';
  } else if (teqC > 820) {
    ringReason = 'SUBLIMATED / CLEARED (TOO HOT)';
  } else if (pDays !== null && pDays < 10.0) {
    ringReason = 'UNSTABLE (CLOSE-IN TIDES & PR DRAG)';
  } else if (teqC <= 215 && hillRadiusRp >= 6.0) {
    // Cold outer giant: bright icy Saturnian ring system physically stable!
    ringType = 'icy';
    ringStrength = rpC >= 4.2 ? 0.92 : 0.74;
    ringReason = `STABLE ICY RING (R_Hill ${hillRadiusRp.toFixed(0)} Rp)`;
  } else if (teqC <= 820 && hillRadiusRp >= 7.5 && (pDays === null || pDays >= 10.0)) {
    // Wide-orbit warm giant (Schlichting & Chang 2011): fainter dark silicate-dust ring!
    // Not every warm giant has rings (~65% deterministic by seed, always on true gas giants >= 6 Rp)
    const hasWarmRing = rpC >= 6.0 || (Math.abs(Math.round(seed)) % 3 !== 0);
    if (hasWarmRing) {
      ringType = 'silicate';
      ringStrength = rpC >= 5.0 ? 0.58 : 0.42;
      ringReason = `ROCKY SILICATE RING (R_Hill ${hillRadiusRp.toFixed(0)} Rp)`;
    } else {
      ringReason = 'RINGLESS WARM GIANT';
    }
  } else {
    ringReason = `UNSTABLE HILL SPHERE (0.45 R_Hill = ${stableZoneRp.toFixed(1)} Rp)`;
  }

  // Atmospheric retention (0 = airless vacuum, 0.35 = tenuous/volcanic, 1.0 = full envelope)
  const isAirlessStripped = rpC < 1.65 && shorelineRatio > 8.5 && teqC < 900;
  const atmoRetained = isAirlessStripped
    ? 0.0
    : (rpC < 1.65 && teqC >= 900)
    ? 0.32
    : (rpC < 1.65 && shorelineRatio > 2.2)
    ? 0.55
    : 1.0;

  // Photoevaporation / escaping hydrodynamic wind tail (Lyman-a / He 10830A on hot giants, Na/SiO on USP lava)
  let photoEvap = 0.0;
  if (rpC >= 1.75 && teqC >= 600) {
    photoEvap = clamp((teqC - 560) / 760, 0.15, 1.0) * clamp(14.0 / Math.max(4.0, vEscKms), 0.45, 1.25);
  } else if (rpC < 1.75 && teqC >= 1020) {
    // Disintegrating / outgassing silicate vapor tail on ultra-short-period lava worlds (like KIC 12557548b!)
    photoEvap = clamp((teqC - 980) / 850, 0.12, 0.85);
  }
  photoEvap = clamp(photoEvap, 0.0, 1.0);

  // Unified human-readable world class consistent across Panel B, Dossier & Sky Vista
  let worldClass;
  if (ringType === 'icy') {
    worldClass = rpC >= 4.2 ? 'COLD RINGED GAS GIANT' : 'COLD RINGED ICE GIANT';
  } else if (ringType === 'silicate') {
    worldClass = rpC >= 4.2 ? 'WARM GAS GIANT (SILICATE RING)' : 'WARM SUB-NEPTUNE (DUST RING)';
  } else if (rpC >= 4.2) {
    worldClass = teqC >= 1200 ? 'ULTRA-HOT GAS GIANT' : teqC >= 750 ? 'HOT GAS GIANT' : 'WARM GAS GIANT';
  } else if (rpC >= 2.25) {
    worldClass = teqC >= 820 ? 'EVAPORATING HOT SUB-NEPTUNE' : teqC <= 360 ? 'TEMPERATE SUB-NEPTUNE' : 'WARM SUB-NEPTUNE';
  } else if (rpC >= 1.60 && teqC >= 245 && teqC <= 560) {
    worldClass = 'HYCEAN / STEAM WORLD';
  } else if (isAirlessStripped) {
    worldClass = 'AIRLESS CRATERED WORLD';
  } else if (teqC >= 900) {
    worldClass = 'MAGMA OCEAN WORLD';
  } else if (teqC <= 190) {
    worldClass = 'GLACIAL ICE WORLD';
  } else if (teqC <= 370) {
    worldClass = tidallyLocked ? 'EYEBALL HZ WORLD' : 'TEMPERATE OCEAN WORLD';
  } else {
    worldClass = 'VENUSIAN SHROUD WORLD';
  }

  return {
    rp: rpC,
    teq: teqC,
    seff: sEffVal,
    aAu: a,
    periodDays: pDays,
    mStar: mStarC,
    massEarth: mEarth,
    gEarth: g,
    vEscKms,
    shorelineRatio,
    tidallyLocked,
    hillRadiusRp,
    stableZoneRp,
    ringType,
    ringStrength,
    ringReason,
    isAirlessStripped,
    atmoRetained,
    photoEvap,
    worldClass,
  };
}
