// ============================================================================
// Exoplanet.md — Astronomical Telemetry & Coordinate Calculations (Pure Math)
// Sexagesimal RA/Dec, Galactic (l,b), IAU Constellation, LY, Photon Year, L*, M*, HZ, 1 R⊕
// ============================================================================

import { clamp, inferSpectralClass, safeNum } from './constants.js';

// All 88 IAU constellations with approximate J2000 celestial centroids (RA deg, Dec deg)
const IAU_CONSTELLATIONS = [
  ['AND', 'ANDROMEDA', 12.0, 38.0],
  ['ANT', 'ANTLIA', 154.0, -33.0],
  ['APS', 'APUS', 242.0, -75.0],
  ['AQR', 'AQUARIUS', 334.0, -10.0],
  ['AQL', 'AQUILA', 295.0, 3.0],
  ['ARA', 'ARA', 260.0, -56.0],
  ['ARI', 'ARIES', 39.0, 21.0],
  ['AUR', 'AURIGA', 90.0, 42.0],
  ['BOO', 'BOOTES', 219.0, 31.0],
  ['CAE', 'CAELUM', 70.0, -38.0],
  ['CAM', 'CAMELOPARDALIS', 90.0, 69.0],
  ['CNC', 'CANCER', 129.0, 20.0],
  ['CVN', 'CANES VENATICI', 197.0, 40.0],
  ['CMA', 'CANIS MAJOR', 102.0, -22.0],
  ['CMI', 'CANIS MINOR', 115.0, 6.0],
  ['CAP', 'CAPRICORNUS', 316.0, -18.0],
  ['CAR', 'CARINA', 130.0, -63.0],
  ['CAS', 'CASSIOPEIA', 18.0, 62.0],
  ['CEN', 'CENTAURUS', 195.0, -47.0],
  ['CEP', 'CEPHEUS', 330.0, 71.0],
  ['CET', 'CETUS', 25.0, -7.0],
  ['CHA', 'CHAMAELEON', 160.0, -79.0],
  ['CIR', 'CIRCINUS', 223.0, -63.0],
  ['COL', 'COLUMBA', 88.0, -35.0],
  ['COM', 'COMA BERENICES', 192.0, 23.0],
  ['CRA', 'CORONA AUSTRALIS', 280.0, -41.0],
  ['CRB', 'CORONA BOREALIS', 238.0, 32.0],
  ['CRV', 'CORVUS', 186.0, -18.5],
  ['CRT', 'CRATER', 171.0, -16.0],
  ['CRU', 'CRUX', 186.5, -60.0],
  ['CYG', 'CYGNUS', 309.0, 44.0],
  ['DEL', 'DELPHINUS', 310.0, 12.0],
  ['DOR', 'DORADO', 80.0, -61.5],
  ['DRA', 'DRACO', 240.0, 67.0],
  ['EQU', 'EQUULEUS', 318.0, 8.0],
  ['ERI', 'ERIDANUS', 50.0, -29.0],
  ['FOR', 'FORNAX', 42.0, -32.0],
  ['GEM', 'GEMINI', 106.0, 22.5],
  ['GRU', 'GRUS', 337.0, -46.0],
  ['HER', 'HERCULES', 260.0, 27.0],
  ['HOR', 'HOROLOGIUM', 49.0, -53.0],
  ['HYA', 'HYDRA', 174.0, -14.5],
  ['HYI', 'HYDRUS', 35.0, -70.0],
  ['IND', 'INDUS', 320.0, -59.0],
  ['LAC', 'LACERTA', 337.0, 46.0],
  ['LEO', 'LEO', 160.0, 13.0],
  ['LMI', 'LEO MINOR', 153.0, 32.0],
  ['LEP', 'LEPUS', 83.0, -19.0],
  ['LIB', 'LIBRA', 228.0, -15.0],
  ['LUP', 'LUPUS', 232.0, -43.0],
  ['LYN', 'LYNX', 120.0, 47.5],
  ['LYR', 'LYRA', 283.0, 36.5],
  ['MEN', 'MENSA', 81.0, -77.5],
  ['MIC', 'MICROSCOPIUM', 314.0, -36.5],
  ['MON', 'MONOCEROS', 106.0, 0.0],
  ['MUS', 'MUSCA', 189.0, -70.0],
  ['NOR', 'NORMA', 241.0, -51.0],
  ['OCT', 'OCTANS', 345.0, -83.0],
  ['OPH', 'OPHIUCHUS', 259.0, -8.0],
  ['ORI', 'ORION', 83.5, 5.5],
  ['PAV', 'PAVO', 294.0, -66.0],
  ['PEG', 'PEGASUS', 340.0, 19.5],
  ['PER', 'PERSEUS', 52.0, 45.0],
  ['PHE', 'PHOENIX', 14.0, -48.5],
  ['PIC', 'PICTOR', 74.0, -52.0],
  ['PSC', 'PISCES', 7.0, 14.0],
  ['PSA', 'PISCIS AUSTRINUS', 334.0, -30.5],
  ['PUP', 'PUPPIS', 114.0, -31.0],
  ['PYX', 'PYXIS', 134.0, -27.5],
  ['RET', 'RETICULUM', 60.0, -60.0],
  ['SGE', 'SAGITTA', 295.0, 19.0],
  ['SGR', 'SAGITTARIUS', 286.0, -28.5],
  ['SCO', 'SCORPIUS', 253.0, -27.0],
  ['SCL', 'SCULPTOR', 7.0, -32.0],
  ['SCT', 'SCUTUM', 280.0, -10.0],
  ['SER', 'SERPENS', 255.0, 6.0],
  ['SEX', 'SEXTANS', 154.0, -2.5],
  ['TAU', 'TAURUS', 65.0, 15.0],
  ['TEL', 'TELESCOPIUM', 290.0, -51.0],
  ['TRI', 'TRIANGULUM', 32.0, 31.5],
  ['TRA', 'TRIANGULUM AUSTRALE', 241.0, -65.5],
  ['TUC', 'TUCANA', 356.0, -65.5],
  ['UMA', 'URSA MAJOR', 170.0, 51.0],
  ['UMI', 'URSA MINOR', 225.0, 77.5],
  ['VEL', 'VELA', 143.0, -47.0],
  ['VIR', 'VIRGO', 201.0, -4.0],
  ['VOL', 'VOLANS', 117.0, -70.0],
  ['VUL', 'VULPECULA', 303.0, 24.5],
];

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function formatRaSexagesimal(raDeg) {
  const ra = safeNum(raDeg, null);
  if (ra === null) return '—';
  const norm = ((ra % 360) + 360) % 360;
  const totalSec = (norm / 15) * 3600;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}h${String(m).padStart(2, '0')}m${s.toFixed(1).padStart(4, '0')}s`;
}

export function formatDecSexagesimal(decDeg) {
  const dec = safeNum(decDeg, null);
  if (dec === null) return '—';
  const sign = dec < 0 ? '-' : '+';
  const absSec = Math.abs(dec) * 3600;
  const d = Math.floor(absSec / 3600);
  const m = Math.floor((absSec % 3600) / 60);
  const s = Math.floor(absSec % 60);
  return `${sign}${String(d).padStart(2, '0')}°${String(m).padStart(2, '0')}'${String(s).padStart(2, '0')}"`;
}

/**
 * Exact J2000 equatorial (RA, Dec) -> Galactic (l, b) in degrees.
 */
export function equatorialToGalactic(raDeg, decDeg) {
  const ra = safeNum(raDeg, null);
  const dec = safeNum(decDeg, null);
  if (ra === null || dec === null) return { l: null, b: null };

  const a = ra * DEG2RAD;
  const d = dec * DEG2RAD;
  const aN = 192.85948 * DEG2RAD;
  const dN = 27.12825 * DEG2RAD;
  const lNcp = 122.93192 * DEG2RAD;

  const sinB = Math.sin(d) * Math.sin(dN) + Math.cos(d) * Math.cos(dN) * Math.cos(a - aN);
  const b = Math.asin(clamp(sinB, -1, 1));
  const y = Math.cos(d) * Math.sin(a - aN);
  const x = Math.sin(d) * Math.cos(dN) - Math.cos(d) * Math.sin(dN) * Math.cos(a - aN);
  const l = ((lNcp - Math.atan2(y, x)) * RAD2DEG + 720) % 360;
  return { l, b: b * RAD2DEG };
}

/**
 * Spherical angular-distance nearest IAU constellation resolver.
 */
export function resolveConstellation(raDeg, decDeg) {
  const ra = safeNum(raDeg, null);
  const dec = safeNum(decDeg, null);
  if (ra === null || dec === null) return { abbr: '—', name: 'UNKNOWN' };

  const r1 = ra * DEG2RAD;
  const d1 = dec * DEG2RAD;
  const x1 = Math.cos(d1) * Math.cos(r1);
  const y1 = Math.cos(d1) * Math.sin(r1);
  const z1 = Math.sin(d1);

  let best = IAU_CONSTELLATIONS[0];
  let bestDot = -2;
  for (let i = 0; i < IAU_CONSTELLATIONS.length; i++) {
    const c = IAU_CONSTELLATIONS[i];
    const r2 = c[2] * DEG2RAD;
    const d2 = c[3] * DEG2RAD;
    const dot = x1 * (Math.cos(d2) * Math.cos(r2)) + y1 * (Math.cos(d2) * Math.sin(r2)) + z1 * Math.sin(d2);
    if (dot > bestDot) {
      bestDot = dot;
      best = c;
    }
  }
  return { abbr: best[0], name: best[1] };
}

/**
 * Compute full 80s star telemetry dossier from target object.
 */
export function computeStarTelemetry(target) {
  const star = target?.star || {};
  const raDeg = safeNum(star.raDeg, null);
  const decDeg = safeNum(star.decDeg, null);
  const teff = safeNum(star.teff, null);
  const rad = safeNum(star.radiusRsun, null);
  const logg = safeNum(star.logg, null);
  const distPc = safeNum(star.distPc, null);
  const tmag = safeNum(star.tmag, null);
  const crowdsap = safeNum(star.crowdsap, null);

  const constellation = resolveConstellation(raDeg, decDeg);
  const gal = equatorialToGalactic(raDeg, decDeg);
  const distLy = distPc !== null ? distPc * 3.26156 : null;

  let photonYearLabel = '—';
  if (distLy !== null && distLy > 0) {
    const yr = 2026 - Math.round(distLy);
    photonYearLabel = yr > 0 ? `${yr} CE` : `${Math.abs(yr) + 1} BCE`;
  }

  let lumLsun = null;
  if (rad !== null && rad > 0 && teff !== null && teff > 0) {
    lumLsun = Math.pow(rad, 2) * Math.pow(teff / 5772, 4);
  }

  let massMsun = null;
  if (rad !== null && rad > 0) {
    if (logg !== null && logg > 2.5 && logg < 5.6) {
      // g_sun = 27420 cm/s^2 (logg_sun = 4.438)
      const mFromLogg = Math.pow(10, logg - 4.438) * rad * rad;
      massMsun = clamp(mFromLogg, 0.08, 2.5);
    } else {
      massMsun = clamp(Math.pow(rad, 1.05), 0.08, 1.6);
    }
  }

  let hzInnerAu = null;
  let hzOuterAu = null;
  let hzPeriodInnerD = null;
  let hzPeriodOuterD = null;
  if (lumLsun !== null && lumLsun > 0) {
    hzInnerAu = 0.95 * Math.sqrt(lumLsun);
    hzOuterAu = 1.67 * Math.sqrt(lumLsun);
    const m = massMsun || 0.4;
    hzPeriodInnerD = Math.sqrt(Math.pow(hzInnerAu, 3) / m) * 365.25;
    hzPeriodOuterD = Math.sqrt(Math.pow(hzOuterAu, 3) / m) * 365.25;
  }

  let earthDepthPpm = null;
  if (rad !== null && rad > 0) {
    earthDepthPpm = Math.pow(0.009158 / rad, 2) * 1e6;
  }

  // Extract clean primary designation (e.g., TOI-270, TOI-1158.01, or TIC ...)
  const rawLabel = String(target?.label || `TIC ${target?.ticId || '—'}`);
  const isKnownHost = /TOI[-\s]?\d+/i.test(rawLabel) || Boolean(target?.siblingInfo);
  const spectral = inferSpectralClass(teff, star.spectralClass);

  return {
    starName: rawLabel,
    ticId: String(target?.ticId || '—'),
    isKnownHost,
    spectral,
    teff,
    radiusRsun: rad,
    logg,
    tmag,
    crowdsap,
    constellation,
    raHms: formatRaSexagesimal(raDeg),
    decDms: formatDecSexagesimal(decDeg),
    galL: gal.l,
    galB: gal.b,
    distPc,
    distLy,
    photonYearLabel,
    lumLsun,
    massMsun,
    hzInnerAu,
    hzOuterAu,
    hzPeriodInnerD,
    hzPeriodOuterD,
    earthDepthPpm,
  };
}
