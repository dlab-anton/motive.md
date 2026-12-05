// ============================================================================
// Exoplanet.md — Panel A: Interactive Multi-Scale Star Map & Cosmic Radar
// 4 Smooth Cosmic Reference Frames:
//   [ALL-SKY]   360° Celestial Sphere Outward From Earth + 7 Iconic Constellations
//               + Milky Way Band + Great-Circle SLERP Slew + Clickable Hunt Stars
//   [SOLAR 3D]  3D Earth-Centered Neighborhood (0–350 LY) + 90 LY Human Radio Bubble
//               + Sweeping Radar + Drop-Stalks + Clickable Hunt Stars
//   [MILKY WAY] 100,000 LY Spiral Galaxy + Sol's 0.3% TESS Bubble + Zoom Loupe
//               + LMC/SMC Satellites + Galactic Rotation Vector
//   [COSMOS]    Logarithmic Powers-of-10 Universe Ladder (Earth -> Voyager 1 ->
//               This Star -> Radio Bubble -> Milky Way -> Andromeda -> 93B LY Universe)
// ============================================================================

import { computeStarTelemetry, equatorialToGalactic } from '../astro-calc.js';
import { COLORS, clamp, escapeHtml, fmtNum, safeNum, setupHiDPICanvas, statusColor } from '../constants.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const LY_PER_PC = 3.26156;
const HUMAN_RADIO_BUBBLE_LY = 90; // 1936 high-power Earth TV -> 2026 = 90 LY

// Exact J2000 Galactic -> Equatorial constants
const A_NGP = 192.85948 * DEG2RAD;
const D_NGP = 27.12825 * DEG2RAD;
const L_NCP = 122.93192 * DEG2RAD;

// 7 Iconic Human-Recognizable Constellations (real J2000 bright-star polylines)
const CONSTELLATION_FIGURES = [
  {
    name: 'ORION',
    labelAt: [83.8, 1.5],
    chains: [
      [[88.79, 7.41], [81.28, 6.35], [83.00, -0.30], [84.05, -1.20], [85.19, -1.94], [86.94, -9.67], [78.63, -8.20], [83.00, -0.30]],
      [[88.79, 7.41], [85.19, -1.94]],
    ],
  },
  {
    name: 'BIG DIPPER',
    labelAt: [186.0, 58.0],
    chains: [
      [[165.93, 61.75], [165.46, 56.38], [178.46, 53.69], [183.86, 57.03], [193.51, 55.96], [200.98, 54.93], [206.89, 49.31]],
      [[183.86, 57.03], [165.93, 61.75]],
    ],
  },
  {
    name: 'CASSIOPEIA',
    labelAt: [14.0, 62.5],
    chains: [
      [[2.29, 59.15], [10.13, 56.54], [14.18, 60.72], [21.45, 60.24], [28.60, 63.67]],
    ],
  },
  {
    name: 'CRUX',
    labelAt: [187.5, -60.5],
    chains: [
      [[187.79, -57.11], [186.65, -63.10]],
      [[191.93, -59.69], [183.79, -58.75]],
    ],
  },
  {
    name: 'SCORPIUS',
    labelAt: [248.0, -29.0],
    chains: [
      [[240.08, -22.62], [241.36, -19.81], [247.35, -26.43], [252.54, -34.29], [253.08, -38.05], [258.04, -43.24], [264.33, -42.99], [263.40, -37.10]],
    ],
  },
  {
    name: 'CYGNUS',
    labelAt: [307.0, 41.0],
    chains: [
      [[310.36, 45.28], [305.56, 40.26], [292.68, 27.96]],
      [[296.24, 45.13], [305.56, 40.26], [311.55, 33.97]],
    ],
  },
  {
    name: 'LEO',
    labelAt: [158.0, 17.5],
    chains: [
      [[152.09, 11.97], [151.83, 16.76], [154.99, 19.84], [154.17, 23.42], [148.19, 26.01], [146.46, 23.77]],
      [[154.99, 19.84], [168.53, 20.52], [177.26, 14.57], [168.56, 15.43], [152.09, 11.97]],
    ],
  },
];

// Iconic human sky landmarks (exact J2000 RA, Dec)
const ALLSKY_LANDMARKS = [
  { id: 'sgra', name: 'SGR A* CORE', ra: 266.42, dec: -29.01, dist: '26,670 LY', note: 'Milky Way Center', kind: 'core' },
  { id: 'proxima', name: 'PROXIMA', ra: 217.43, dec: -62.68, dist: '4.2 LY', note: 'Nearest Star to Earth', kind: 'star' },
  { id: 'sirius', name: 'SIRIUS', ra: 101.29, dec: -16.72, dist: '8.6 LY', note: 'Brightest Star in Sky', kind: 'star' },
  { id: 'vega', name: 'VEGA', ra: 279.23, dec: 38.78, dist: '25.0 LY', note: 'Summer Triangle Star', kind: 'star' },
  { id: 'polaris', name: 'POLARIS', ra: 37.95, dec: 89.26, dist: '433 LY', note: 'Earth North Star', kind: 'star' },
  { id: 'lmc', name: 'LMC', ra: 80.89, dec: -69.76, dist: '163,000 LY', note: 'Satellite Dwarf Galaxy', kind: 'galaxy' },
  { id: 'm31', name: 'ANDROMEDA', ra: 10.68, dec: 41.27, dist: '2.54M LY', note: 'Nearest Major Galaxy', kind: 'galaxy' },
];

// Iconic nearby stars in Galactic (l, b, distLy) for SOLAR 3D view
const LOCAL_3D_STARS = [
  { name: 'PROXIMA', l: 313.9, b: -1.9, dLy: 4.24, note: 'Nearest star to Earth' },
  { name: 'BARNARD', l: 31.0, b: 14.1, dLy: 5.96, note: 'Fast red dwarf' },
  { name: 'SIRIUS', l: 227.2, b: -8.9, dLy: 8.60, note: 'Brightest star in sky' },
  { name: 'TAU CETI', l: 173.1, b: -73.4, dLy: 11.91, note: 'Nearby Sun-like star' },
  { name: 'VEGA', l: 67.4, b: 19.2, dLy: 25.04, note: 'A0V reference star' },
  { name: 'TRAPPIST-1', l: 69.7, b: -56.6, dLy: 40.66, note: '7 Earth-sized worlds' },
  { name: '51 PEGASI', l: 90.1, b: -34.7, dLy: 50.6, note: '1st exoplanet around Sun-like star' },
];

// Logarithmic Cosmic Distance Ladder milestones (log10(distance in LY))
const COSMOS_MILESTONES = [
  { name: 'VOYAGER 1', distLy: 0.0026, ang: -2.4, color: '#00D8FF', note: 'Farthest human spacecraft (25B km)' },
  { name: 'PROXIMA CEN', distLy: 4.24, ang: -0.9, color: '#B0D4FF', note: 'Nearest star to Earth' },
  { name: '90 LY RADIO', distLy: 90, ang: 0.65, color: '#FFB000', note: '1936 Earth TV broadcast frontier' },
  { name: 'TESS BUBBLE', distLy: 300, ang: 2.15, color: '#00FF9D', note: 'Our exoplanet hunt radius (~0.3% of Milky Way)' },
  { name: 'SGR A* CORE', distLy: 26670, ang: -1.65, color: '#FFB000', note: 'Center of our Milky Way galaxy' },
  { name: 'MILKY WAY', distLy: 100000, ang: 0.08, color: '#8CC4FF', note: '~200–400 billion stars' },
  { name: 'ANDROMEDA M31', distLy: 2.54e6, ang: 1.45, color: '#C6A5FF', note: 'Nearest major spiral galaxy' },
  { name: 'LANIAKEA', distLy: 5.2e8, ang: -2.9, color: '#9EA8FF', note: 'Our home galaxy supercluster' },
  { name: 'UNIVERSE', distLy: 4.65e10, ang: -0.35, color: '#FF6B9D', note: 'Observable cosmos radius (93B LY across · ~2T galaxies)' },
];

function galacticToEquatorial(lDeg, bDeg) {
  const l = lDeg * DEG2RAD;
  const b = bDeg * DEG2RAD;
  const sinD = Math.sin(b) * Math.sin(D_NGP) + Math.cos(b) * Math.cos(D_NGP) * Math.cos(L_NCP - l);
  const d = Math.asin(clamp(sinD, -1, 1));
  const y = Math.cos(b) * Math.sin(L_NCP - l);
  const x = Math.sin(b) * Math.cos(D_NGP) - Math.cos(b) * Math.sin(D_NGP) * Math.cos(L_NCP - l);
  const a = ((Math.atan2(y, x) + A_NGP) * RAD2DEG + 720) % 360;
  return { ra: a, dec: d * RAD2DEG };
}

function raDecToVec(raDeg, decDeg) {
  const r = raDeg * DEG2RAD;
  const d = decDeg * DEG2RAD;
  return [Math.cos(d) * Math.cos(r), Math.cos(d) * Math.sin(r), Math.sin(d)];
}

function vecToRaDec(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  const x = v[0] / len;
  const y = v[1] / len;
  const z = clamp(v[2] / len, -1, 1);
  return {
    ra: ((Math.atan2(y, x) * RAD2DEG) + 360) % 360,
    dec: Math.asin(z) * RAD2DEG,
  };
}

function slerpRaDec(ra1, dec1, ra2, dec2, u) {
  const v1 = raDecToVec(ra1, dec1);
  const v2 = raDecToVec(ra2, dec2);
  const dot = clamp(v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2], -1, 1);
  const omega = Math.acos(dot);
  if (omega < 1e-4) return { ra: ra2, dec: dec2, sepDeg: 0 };
  const sinO = Math.sin(omega);
  const w1 = Math.sin((1 - u) * omega) / sinO;
  const w2 = Math.sin(u * omega) / sinO;
  const out = vecToRaDec([
    v1[0] * w1 + v2[0] * w2,
    v1[1] * w1 + v2[1] * w2,
    v1[2] * w1 + v2[2] * w2,
  ]);
  return { ra: out.ra, dec: out.dec, sepDeg: omega * RAD2DEG };
}

function galacticCartesian(lDeg, bDeg, distLy) {
  const l = lDeg * DEG2RAD;
  const b = bDeg * DEG2RAD;
  const cb = Math.cos(b);
  return {
    x: distLy * cb * Math.cos(l),
    y: distLy * cb * Math.sin(l),
    z: distLy * Math.sin(b),
  };
}

function easeInOutCubic(t) {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function wrapDeltaDeg(target, current) {
  return (((target - current) % 360) + 540) % 360 - 180;
}

function wrapDeltaRad(target, current) {
  const twoPi = Math.PI * 2;
  return (((target - current) % twoPi) + twoPi * 1.5) % twoPi - Math.PI;
}

function buildMilkyWayCloud() {
  let seed = 133742;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const gauss = () => (rand() + rand() + rand() - 1.5) * 0.85;

  const pts = [];
  const armAngles = [0.25, 1.82, 3.39, 4.96];
  for (let a = 0; a < armAngles.length; a++) {
    const base = armAngles[a];
    for (let i = 0; i < 260; i++) {
      const frac = Math.pow(rand(), 0.78);
      const r = 0.14 + frac * 0.84;
      const wind = Math.log(r / 0.12) * 2.45;
      const spread = (0.045 + r * 0.13) * gauss();
      const ang = base + wind + spread;
      pts.push({
        x: Math.cos(ang) * r,
        y: Math.sin(ang) * r,
        alpha: clamp((1.05 - r * 0.75) * (0.32 + rand() * 0.48), 0.08, 0.72),
        size: rand() > 0.88 ? 1.5 : 1.0,
        warm: r < 0.34,
      });
    }
  }
  for (let i = 0; i < 100; i++) {
    const u = (rand() - 0.5) * 0.42;
    const x = u * 0.88 + gauss() * 0.032;
    const y = 0.533 + u * 0.32 + gauss() * 0.032;
    pts.push({ x, y, alpha: 0.48, size: 1.15, warm: false });
  }
  for (let i = 0; i < 220; i++) {
    const bx = gauss() * 0.17;
    const by = gauss() * 0.075;
    const rot = -0.45;
    pts.push({
      x: bx * Math.cos(rot) - by * Math.sin(rot),
      y: bx * Math.sin(rot) + by * Math.cos(rot),
      alpha: 0.55,
      size: 1.25,
      warm: true,
    });
  }
  return pts;
}

const MILKY_WAY_CLOUD = buildMilkyWayCloud();

export class SkyRadarPanel {
  constructor(onSelectSector, onSelectTarget) {
    this.canvas = document.getElementById('canvas-sky-radar');
    this.canvasWrap = document.getElementById('sky-canvas-wrap');
    this.modeTabs = document.getElementById('sky-mode-tabs');
    this.camCcdLabel = document.getElementById('sky-cam-ccd');
    this.coordsEl = document.getElementById('sky-coords');
    this.tmagEl = document.getElementById('sky-tmag');
    this.hoverTipEl = document.getElementById('sky-hover-tip');
    this.camGridEl = document.getElementById('cam-ccd-grid');
    this.sectorChipsEl = document.getElementById('sky-sector-chips');
    this.onSelectSector = onSelectSector || (() => {});
    this.onSelectTarget = onSelectTarget || null;

    this.mode = 'allsky'; // 'allsky' | 'local3d' | 'galaxy' | 'cosmos'
    this._modeAnim = 1;
    this._simTime = 0;

    // Smooth star-to-star SLERP slew state
    this._lastTargetTic = null;
    this._slewFrom = null;
    this._slewTo = null;
    this._curRa = null;
    this._curDec = null;
    this._slewProg = 1;
    this._slewTrailAlpha = 0;
    this._slewSepDeg = 0;
    this._lockPing = 1;

    // All-sky interactive camera
    this.centerRa = 180;
    this.targetCenterRa = null;
    this.velRa = 0;
    this.allSkyZoom = 1.0;
    this.targetAllSkyZoom = 1.0;

    // Solar 3D interactive camera
    this.localYaw = 0.55;
    this.localPitch = 0.54;
    this.targetLocalYaw = null;
    this.velLocalYaw = 0;
    this.velLocalPitch = 0;
    this.localScaleLy = 100;
    this.targetLocalScaleLy = 100;
    this.localManualZoom = false;
    this._curLocalVec = { x: 0, y: 0, z: 0 };

    // Milky Way & Cosmos interactive state
    this.galaxyZoom = 1.0;
    this.targetGalaxyZoom = 1.0;
    this._curGalL = 0;
    this._curLogDist = Math.log10(70);

    // Pointer drag, click & hover state
    this.dragging = false;
    this.dragLast = { x: 0, y: 0 };
    this._pointerMoved = 0;
    this.pointerPx = null;
    this._hitTargets = [];
    this._lastRenderedChipsKey = '';

    this._bindEvents();
  }

  _bindEvents() {
    this.modeTabs?.querySelectorAll('button[data-sky-mode]').forEach((btn) => {
      btn.addEventListener('click', () => this.setMode(btn.dataset.skyMode));
    });

    const el = this.canvasWrap || this.canvas;
    if (!el) return;

    el.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this._pointerMoved = 0;
      this.targetCenterRa = null;
      this.targetLocalYaw = null;
      this.velRa = 0;
      this.velLocalYaw = 0;
      this.velLocalPitch = 0;
      this.dragLast = { x: e.clientX, y: e.clientY };
      el.setPointerCapture?.(e.pointerId);
    });

    el.addEventListener('pointermove', (e) => {
      const rect = el.getBoundingClientRect();
      this.pointerPx = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      if (!this.dragging) return;
      const dx = e.clientX - this.dragLast.x;
      const dy = e.clientY - this.dragLast.y;
      this._pointerMoved += Math.hypot(dx, dy);
      this.dragLast = { x: e.clientX, y: e.clientY };

      if (this.mode === 'allsky') {
        const step = (dx * 0.52) / Math.max(0.8, this.allSkyZoom);
        this.centerRa = (this.centerRa + step + 360) % 360;
        this.velRa = step;
      } else if (this.mode === 'local3d') {
        const dYaw = dx * 0.011;
        const dPitch = dy * 0.009;
        this.localYaw += dYaw;
        this.localPitch = clamp(this.localPitch + dPitch, 0.14, 1.42);
        this.velLocalYaw = dYaw;
        this.velLocalPitch = dPitch;
      }
    });

    const endDrag = () => {
      if (this.dragging && this._pointerMoved < 6) {
        const hit = this._findHoveredTarget();
        if (hit?.ticId && this.onSelectTarget) {
          this.onSelectTarget(hit.runId || '', hit.ticId);
        }
      }
      this.dragging = false;
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', () => { this.dragging = false; });
    el.addEventListener('pointerleave', () => {
      this.dragging = false;
      this.pointerPx = null;
      this.hoverTipEl?.classList.add('hidden');
    });

    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.mode === 'allsky') {
        const factor = e.deltaY > 0 ? 0.90 : 1.11;
        this.targetAllSkyZoom = clamp(this.targetAllSkyZoom * factor, 1.0, 2.6);
      } else if (this.mode === 'local3d') {
        this.localManualZoom = true;
        const factor = e.deltaY > 0 ? 1.12 : 0.89;
        this.targetLocalScaleLy = clamp(this.targetLocalScaleLy * factor, 18, 420);
      } else if (this.mode === 'galaxy') {
        const factor = e.deltaY > 0 ? 0.88 : 1.14;
        this.targetGalaxyZoom = clamp(this.targetGalaxyZoom * factor, 0.72, 4.8);
      }
    }, { passive: false });

    el.addEventListener('dblclick', () => {
      if (this.mode === 'allsky') {
        this.targetCenterRa = this._slewTo ? this._slewTo.ra : 180;
        this.targetAllSkyZoom = 1.0;
      } else if (this.mode === 'local3d') {
        this.localManualZoom = false;
        this.targetLocalYaw = 0.55;
        this.localPitch = 0.54;
      } else if (this.mode === 'galaxy') {
        this.targetGalaxyZoom = this.targetGalaxyZoom > 1.5 ? 1.0 : 3.4;
      }
    });
  }

  setMode(nextMode) {
    if (!['allsky', 'local3d', 'galaxy', 'cosmos'].includes(nextMode) || nextMode === this.mode) return;
    this.mode = nextMode;
    this._modeAnim = 0;
    this.hoverTipEl?.classList.add('hidden');
    this.modeTabs?.querySelectorAll('button[data-sky-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.skyMode === nextMode);
    });
  }

  _projectMollweide(raDeg, decDeg, cx, cy, rx, ry) {
    const lon = (((this.centerRa - raDeg) % 360) + 540) % 360 - 180;
    const latRad = clamp(decDeg, -89.9, 89.9) * DEG2RAD;
    let theta = latRad;
    const target = Math.PI * Math.sin(latRad);
    for (let i = 0; i < 4; i++) {
      const denom = 2 + 2 * Math.cos(2 * theta);
      if (Math.abs(denom) < 1e-6) break;
      theta -= (2 * theta + Math.sin(2 * theta) - target) / denom;
    }
    return {
      x: cx + (lon / 180) * Math.cos(theta) * rx,
      y: cy - Math.sin(theta) * ry,
    };
  }

  render(snapshot, activeSectorIdx, dtMs = 16) {
    this._simTime += dtMs / 1000;
    this._modeAnim = Math.min(1, this._modeAnim + dtMs / 320);

    const target = snapshot?.target;
    const star = target?.star || {};
    const sectors = Array.isArray(target?.sectors) ? target.sectors : [];
    const activeSec = sectors[activeSectorIdx] || sectors[0] || null;
    const ra = safeNum(star.raDeg, null);
    const dec = safeNum(star.decDeg, null);
    const astro = computeStarTelemetry(target);

    // Trigger smooth great-circle slew + smart meridian auto-follow on target switch
    if (target?.ticId && target.ticId !== this._lastTargetTic) {
      this._lastTargetTic = target.ticId;
      if (ra !== null && dec !== null) {
        if (this._curRa !== null && this._curDec !== null) {
          this._slewFrom = { ra: this._curRa, dec: this._curDec };
          this._slewTo = { ra, dec };
          this._slewProg = 0;
          this._slewTrailAlpha = 1.0;
          this._lockPing = 0;
        } else {
          this._slewFrom = { ra, dec };
          this._slewTo = { ra, dec };
          this._curRa = ra;
          this._curDec = dec;
          this._slewProg = 1;
          this._slewTrailAlpha = 0;
          this._lockPing = 0;
        }

        // Smoothly rotate central meridian if new star sits close to Mollweide wrap seam
        if (!this.dragging && Math.abs(wrapDeltaDeg(ra, this.centerRa)) > 112) {
          this.targetCenterRa = ra;
        }
      }

      if (!this.localManualZoom && astro.distLy !== null) {
        this.targetLocalScaleLy = clamp(Math.max(45, astro.distLy * 1.48), 32, 340);
      }

      // Gently frame the 3D Solar vector at a scenic ~35° angle so laser beam reads cleanly
      if (!this.dragging && astro.galL !== null) {
        const lRad = astro.galL * DEG2RAD;
        this.targetLocalYaw = -lRad + 0.65;
      }
    }

    // Advance SLERP slew
    if (this._slewTo) {
      if (this._slewProg < 1) {
        this._slewProg = Math.min(1, this._slewProg + dtMs / 820);
        const eased = easeInOutCubic(this._slewProg);
        const sl = slerpRaDec(this._slewFrom.ra, this._slewFrom.dec, this._slewTo.ra, this._slewTo.dec, eased);
        this._curRa = sl.ra;
        this._curDec = sl.dec;
        this._slewSepDeg = sl.sepDeg;
      } else {
        this._curRa = this._slewTo.ra;
        this._curDec = this._slewTo.dec;
        this._slewTrailAlpha = Math.max(0, this._slewTrailAlpha - dtMs / 2200);
        this._lockPing = Math.min(1, this._lockPing + dtMs / 750);
      }
    }

    // Smooth camera inertia & easing
    const lerpK = clamp(dtMs / 150, 0.08, 0.36);
    if (this.targetCenterRa !== null) {
      const diff = wrapDeltaDeg(this.targetCenterRa, this.centerRa);
      this.centerRa = (this.centerRa + diff * lerpK * 0.72 + 360) % 360;
      if (Math.abs(diff) < 0.25) {
        this.centerRa = this.targetCenterRa;
        this.targetCenterRa = null;
      }
    } else if (!this.dragging && Math.abs(this.velRa) > 0.01) {
      this.centerRa = (this.centerRa + this.velRa + 360) % 360;
      this.velRa *= 0.90;
    }

    if (this.targetLocalYaw !== null && !this.dragging) {
      const dy = wrapDeltaRad(this.targetLocalYaw, this.localYaw);
      this.localYaw += dy * lerpK * 0.65;
      if (Math.abs(dy) < 0.005) {
        this.localYaw = this.targetLocalYaw;
        this.targetLocalYaw = null;
      }
    } else if (!this.dragging) {
      if (Math.abs(this.velLocalYaw) > 0.0002) {
        this.localYaw += this.velLocalYaw;
        this.velLocalYaw *= 0.90;
      }
      if (Math.abs(this.velLocalPitch) > 0.0002) {
        this.localPitch = clamp(this.localPitch + this.velLocalPitch, 0.14, 1.42);
        this.velLocalPitch *= 0.90;
      }
    }

    this.allSkyZoom += (this.targetAllSkyZoom - this.allSkyZoom) * lerpK;
    this.localScaleLy += (this.targetLocalScaleLy - this.localScaleLy) * lerpK;
    this.galaxyZoom += (this.targetGalaxyZoom - this.galaxyZoom) * lerpK;

    if (astro.galL !== null) {
      const dL = wrapDeltaDeg(astro.galL, this._curGalL);
      this._curGalL = (this._curGalL + dL * lerpK + 360) % 360;
    }
    if (astro.distLy !== null && astro.distLy > 0) {
      const targetLog = Math.log10(astro.distLy);
      this._curLogDist += (targetLog - this._curLogDist) * lerpK;
    }

    if (astro.galL !== null && astro.galB !== null) {
      const dLy = astro.distLy ?? 65;
      const goalVec = galacticCartesian(astro.galL, astro.galB, dLy);
      this._curLocalVec.x += (goalVec.x - this._curLocalVec.x) * lerpK;
      this._curLocalVec.y += (goalVec.y - this._curLocalVec.y) * lerpK;
      this._curLocalVec.z += (goalVec.z - this._curLocalVec.z) * lerpK;
    }

    // Update top-left HUD & Camera/CCD badge
    const cam = safeNum(activeSec?.camera, null);
    const ccd = safeNum(activeSec?.ccd, null);
    if (this.camCcdLabel) {
      this.camCcdLabel.textContent = `CAM ${cam ?? '—'} · CCD ${ccd ?? '—'}`;
    }

    if (this.coordsEl) {
      const slewTag = this._slewProg < 0.99 && this._slewSepDeg > 1
        ? ` · SLEW Δ${this._slewSepDeg.toFixed(1)}°`
        : '';
      this.coordsEl.textContent = `${astro.constellation.abbr} · ${astro.constellation.name} | ${astro.raHms} ${astro.decDms}${slewTag}`;
    }
    if (this.tmagEl) {
      const lyStr = astro.distLy !== null ? `${astro.distLy.toFixed(1)} LY (${astro.photonYearLabel})` : `d ${fmtNum(star.distPc, 1, ' pc')}`;
      const radioStr = astro.distLy !== null
        ? (astro.distLy <= HUMAN_RADIO_BUBBLE_LY ? ' · RADIO REACHED' : ' · BEYOND 90LY RADIO')
        : '';
      this.tmagEl.textContent = `${lyStr}${radioStr} · Tmag ${fmtNum(star.tmag, 2)}`;
    }

    this._renderCamCcdMatrix(cam, ccd);
    this._renderSectorChips(target, sectors, activeSectorIdx);

    // Canvas draw
    const res = setupHiDPICanvas(this.canvas);
    if (!res) return;
    const { ctx, w, h } = res;

    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    this._hitTargets = [];
    const mEase = easeInOutCubic(this._modeAnim);
    ctx.save();
    if (this._modeAnim < 1) {
      const sc = 0.94 + 0.06 * mEase;
      ctx.globalAlpha = clamp(0.25 + 0.75 * mEase, 0, 1);
      ctx.translate(w * 0.5, h * 0.5);
      ctx.scale(sc, sc);
      ctx.translate(-w * 0.5, -h * 0.5);
    }

    if (this.mode === 'allsky') {
      this._drawAllSky(ctx, w, h, snapshot, target, astro);
    } else if (this.mode === 'local3d') {
      this._drawLocalSolar3D(ctx, w, h, snapshot, target, astro);
    } else if (this.mode === 'galaxy') {
      this._drawMilkyWay(ctx, w, h, target, astro);
    } else {
      this._drawCosmosLadder(ctx, w, h, target, astro);
    }
    ctx.restore();

    this._updateHoverTooltip(ctx, w, h);
  }

  // ==========================================================================
  // VIEW 1: ALL-SKY 360° VIEW FROM EARTH + 7 CONSTELLATIONS + MILKY WAY BAND
  // ==========================================================================
  _drawAllSky(ctx, w, h, snapshot, target, astro) {
    const padX = 10;
    const padY = 14;
    const cx = w * 0.5;
    const cy = h * 0.53;
    const rx = Math.max(24, (w * 0.5 - padX) * this.allSkyZoom);
    const ry = Math.max(20, (h * 0.41 - padY * 0.35) * this.allSkyZoom);

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#060A11';
    ctx.fill();
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.clip();

    // Luminous Milky Way dust band along Galactic Equator
    const drawGalCurve = (bOffset, strokeStyle, lineW, dash = []) => {
      ctx.save();
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineW;
      ctx.setLineDash(dash);
      ctx.beginPath();
      let prevX = null;
      for (let l = 0; l <= 360; l += 4) {
        const eq = galacticToEquatorial(l, bOffset);
        const pt = this._projectMollweide(eq.ra, eq.dec, cx, cy, rx, ry);
        if (prevX === null || Math.abs(pt.x - prevX) > rx * 0.55) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
        prevX = pt.x;
      }
      ctx.stroke();
      ctx.restore();
    };
    drawGalCurve(0, 'rgba(120, 172, 235, 0.085)', Math.max(10, ry * 0.16));
    drawGalCurve(0, 'rgba(155, 200, 255, 0.095)', Math.max(4, ry * 0.07));
    drawGalCurve(9.5, 'rgba(122, 140, 168, 0.16)', 0.7, [2, 4]);
    drawGalCurve(-9.5, 'rgba(122, 140, 168, 0.16)', 0.7, [2, 4]);
    drawGalCurve(0, 'rgba(165, 195, 235, 0.34)', 0.9, [4, 4]);

    // Glowing Galactic Bulge around Sgr A*
    const corePt = this._projectMollweide(266.42, -29.01, cx, cy, rx, ry);
    const bulgeR = Math.max(14, ry * 0.24);
    const bulgeGrad = ctx.createRadialGradient(corePt.x, corePt.y, 1, corePt.x, corePt.y, bulgeR);
    bulgeGrad.addColorStop(0, 'rgba(255, 196, 110, 0.28)');
    bulgeGrad.addColorStop(0.5, 'rgba(255, 165, 78, 0.09)');
    bulgeGrad.addColorStop(1, 'rgba(5, 7, 10, 0)');
    ctx.fillStyle = bulgeGrad;
    ctx.beginPath();
    ctx.arc(corePt.x, corePt.y, bulgeR, 0, Math.PI * 2);
    ctx.fill();

    // RA / Dec graticules
    ctx.strokeStyle = 'rgba(27, 38, 56, 0.56)';
    ctx.lineWidth = 0.7;
    for (const decLine of [-60, -30, 0, 30, 60]) {
      ctx.beginPath();
      let prevX = null;
      for (let r = 0; r <= 360; r += 8) {
        const pt = this._projectMollweide(r, decLine, cx, cy, rx, ry);
        if (prevX === null || Math.abs(pt.x - prevX) > rx * 0.55) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
        prevX = pt.x;
      }
      ctx.stroke();
    }
    for (const raLine of [0, 60, 120, 180, 240, 300]) {
      ctx.beginPath();
      for (let d = -84; d <= 84; d += 6) {
        const pt = this._projectMollweide(raLine, d, cx, cy, rx, ry);
        if (d === -84) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
    }

    // 7 Iconic Constellation Stick-Figures (real J2000 bright stars!)
    ctx.strokeStyle = 'rgba(130, 190, 235, 0.24)';
    ctx.lineWidth = 0.85;
    for (const fig of CONSTELLATION_FIGURES) {
      for (const chain of fig.chains) {
        ctx.beginPath();
        let prev = null;
        for (const [sRa, sDec] of chain) {
          const pt = this._projectMollweide(sRa, sDec, cx, cy, rx, ry);
          if (!prev || Math.abs(pt.x - prev.x) > rx * 0.45) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
          prev = pt;
        }
        ctx.stroke();

        ctx.fillStyle = 'rgba(205, 232, 255, 0.52)';
        for (const [sRa, sDec] of chain) {
          const pt = this._projectMollweide(sRa, sDec, cx, cy, rx, ry);
          ctx.fillRect(pt.x - 0.9, pt.y - 0.9, 1.8, 1.8);
        }
      }
      if (w > 260) {
        const lp = this._projectMollweide(fig.labelAt[0], fig.labelAt[1], cx, cy, rx, ry);
        ctx.fillStyle = 'rgba(128, 162, 198, 0.45)';
        ctx.font = '6.5px "JetBrains Mono", monospace';
        ctx.fillText(fig.name, lp.x + 2, lp.y);
      }
    }

    // Earth Ecliptic Plane (ε = 23.44°)
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 176, 0, 0.22)';
    ctx.lineWidth = 0.8;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    let prevEcX = null;
    for (let lam = 0; lam <= 360; lam += 5) {
      const lRad = lam * DEG2RAD;
      const eps = 23.439 * DEG2RAD;
      const decE = Math.asin(Math.sin(eps) * Math.sin(lRad)) * RAD2DEG;
      const raE = ((Math.atan2(Math.cos(eps) * Math.sin(lRad), Math.cos(lRad)) * RAD2DEG) + 360) % 360;
      const pt = this._projectMollweide(raE, decE, cx, cy, rx, ry);
      if (prevEcX === null || Math.abs(pt.x - prevEcX) > rx * 0.55) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
      prevEcX = pt.x;
    }
    ctx.stroke();
    ctx.restore();

    // TESS Continuous Viewing Zones (North & South Ecliptic Poles)
    for (const cvz of [
      { label: 'CVZ-N', ra: 270, dec: 66.56 },
      { label: 'CVZ-S', ra: 90, dec: -66.56 },
    ]) {
      const p = this._projectMollweide(cvz.ra, cvz.dec, cx, cy, rx, ry);
      ctx.strokeStyle = 'rgba(0, 216, 255, 0.28)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
      ctx.stroke();
      if (w > 280) {
        ctx.fillStyle = 'rgba(0, 216, 255, 0.50)';
        ctx.font = '7px "JetBrains Mono", monospace';
        ctx.fillText(cvz.label, p.x + 9, p.y + 2);
      }
    }

    // Smoothly slewed TESS 4-Camera Footprint Strip
    if (this._curRa !== null && this._curDec !== null) {
      const stripRa = this._curRa;
      const isSouth = this._curDec < 0;
      const decStart = isSouth ? -88 : 4;
      const decEnd = isSouth ? -4 : 88;
      ctx.fillStyle = 'rgba(0, 216, 255, 0.095)';
      ctx.strokeStyle = 'rgba(0, 216, 255, 0.56)';
      ctx.lineWidth = 1;
      for (let cIdx = 0; cIdx < 4; cIdx++) {
        const d0 = decStart + ((decEnd - decStart) * cIdx) / 4;
        const d1 = decStart + ((decEnd - decStart) * (cIdx + 1)) / 4;
        const p1 = this._projectMollweide((stripRa - 12 + 360) % 360, d0, cx, cy, rx, ry);
        const p2 = this._projectMollweide((stripRa + 12) % 360, d0, cx, cy, rx, ry);
        const p3 = this._projectMollweide((stripRa + 12) % 360, d1, cx, cy, rx, ry);
        const p4 = this._projectMollweide((stripRa - 12 + 360) % 360, d1, cx, cy, rx, ry);
        if (Math.abs(p2.x - p1.x) < rx * 0.6) {
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.lineTo(p3.x, p3.y);
          ctx.lineTo(p4.x, p4.y);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    // Human-familiar reference landmarks
    const showLabels = w > 250;
    for (const lm of ALLSKY_LANDMARKS) {
      const pt = this._projectMollweide(lm.ra, lm.dec, cx, cy, rx, ry);
      this._hitTargets.push({ x: pt.x, y: pt.y, r: 8, text: `${lm.name} · ${lm.dist} (${lm.note})` });

      if (lm.kind === 'core') {
        const pulse = 3.5 + 1.2 * Math.sin(this._simTime * 3.0);
        ctx.strokeStyle = 'rgba(255, 176, 0, 0.85)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - pulse);
        ctx.lineTo(pt.x + pulse, pt.y);
        ctx.lineTo(pt.x, pt.y + pulse);
        ctx.lineTo(pt.x - pulse, pt.y);
        ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = '#FFB000';
        ctx.fillRect(pt.x - 1, pt.y - 1, 2, 2);
        if (showLabels) {
          ctx.fillStyle = 'rgba(255, 195, 92, 0.88)';
          ctx.font = '7.5px "JetBrains Mono", monospace';
          ctx.fillText('SGR A* CORE', pt.x + 6, pt.y + 3);
        }
      } else if (lm.kind === 'galaxy') {
        ctx.strokeStyle = 'rgba(182, 136, 255, 0.72)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(pt.x, pt.y, 4.2, 2.2, -0.45, 0, Math.PI * 2);
        ctx.stroke();
        if (showLabels) {
          ctx.fillStyle = 'rgba(198, 165, 255, 0.72)';
          ctx.font = '7px "JetBrains Mono", monospace';
          ctx.fillText(lm.name, pt.x + 6, pt.y + 2);
        }
      } else {
        ctx.fillStyle = 'rgba(225, 240, 255, 0.65)';
        ctx.fillRect(pt.x - 1, pt.y - 1, 2, 2);
        if (showLabels && (lm.id === 'sirius' || lm.id === 'proxima' || w > 420)) {
          ctx.fillStyle = 'rgba(165, 190, 220, 0.65)';
          ctx.font = '7px "JetBrains Mono", monospace';
          ctx.fillText(lm.name, pt.x + 4, pt.y + 2);
        }
      }
    }

    // Great-Circle SLERP Slew Arc Trail
    if (this._slewFrom && this._slewTo && this._slewTrailAlpha > 0.02 && this._slewSepDeg > 1.5) {
      ctx.save();
      ctx.strokeStyle = `rgba(0, 216, 255, ${(0.80 * this._slewTrailAlpha).toFixed(3)})`;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      const steps = 28;
      let prevX = null;
      const maxU = easeInOutCubic(this._slewProg);
      for (let i = 0; i <= steps; i++) {
        const u = (i / steps) * maxU;
        const sl = slerpRaDec(this._slewFrom.ra, this._slewFrom.dec, this._slewTo.ra, this._slewTo.dec, u);
        const pt = this._projectMollweide(sl.ra, sl.dec, cx, cy, rx, ry);
        if (prevX === null || Math.abs(pt.x - prevX) > rx * 0.55) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
        prevX = pt.x;
      }
      ctx.stroke();
      ctx.restore();
    }

    // Visited hunt stars (clickable to jump in Console!)
    const visited = Array.isArray(snapshot?.visited) ? snapshot.visited : [];
    for (const v of visited) {
      const pt = this._projectMollweide(v.raDeg, v.decDeg, cx, cy, rx, ry);
      ctx.fillStyle = statusColor(v.status);
      ctx.fillRect(pt.x - 1.7, pt.y - 1.7, 3.4, 3.4);
      const lyTxt = v.distPc ? `${(v.distPc * LY_PER_PC).toFixed(1)} LY` : '—';
      this._hitTargets.push({
        x: pt.x,
        y: pt.y,
        r: 8,
        ticId: v.ticId,
        runId: v.runId || '',
        text: `${v.label || `TIC ${v.ticId}`} · ${lyTxt} · ${v.status} [CLICK]`,
      });
    }

    // Smoothly slewed Active Target Acquisition Reticle + Lock Ping
    if (this._curRa !== null && this._curDec !== null) {
      const pt = this._projectMollweide(this._curRa, this._curDec, cx, cy, rx, ry);
      const col = statusColor(target?.status);
      const lockEase = easeInOutCubic(this._slewProg);
      const b = 22 - lockEase * 14;
      const arm = 4.5;

      if (this._slewProg >= 0.99 && this._lockPing < 1) {
        ctx.strokeStyle = `rgba(0, 255, 157, ${(1 - this._lockPing).toFixed(3)})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4 + this._lockPing * 22, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.strokeStyle = this._slewProg < 0.99 ? COLORS.amber : COLORS.cyan;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(pt.x - b, pt.y - b + arm); ctx.lineTo(pt.x - b, pt.y - b); ctx.lineTo(pt.x - b + arm, pt.y - b);
      ctx.moveTo(pt.x + b - arm, pt.y - b); ctx.lineTo(pt.x + b, pt.y - b); ctx.lineTo(pt.x + b, pt.y - b + arm);
      ctx.moveTo(pt.x - b, pt.y + b - arm); ctx.lineTo(pt.x - b, pt.y + b); ctx.lineTo(pt.x - b + arm, pt.y + b);
      ctx.moveTo(pt.x + b - arm, pt.y + b); ctx.lineTo(pt.x + b, pt.y + b); ctx.lineTo(pt.x + b, pt.y + b - arm);
      ctx.stroke();

      ctx.fillStyle = col;
      ctx.fillRect(pt.x - 2.5, pt.y - 2.5, 5, 5);
    }

    ctx.restore();

    if (this.allSkyZoom <= 1.03) {
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = COLORS.muted;
    ctx.font = '8px "JetBrains Mono", monospace';
    ctx.fillText('360° SKY FROM EARTH · CONSTELLATIONS + MILKY WAY', 6, h - 5);
    const rightTxt = `DRAG PAN · CLICK STAR · ${this.allSkyZoom.toFixed(1)}×`;
    ctx.fillStyle = COLORS.dim;
    ctx.fillText(rightTxt, Math.max(210, w - ctx.measureText(rightTxt).width - 6), h - 5);
  }

  // ==========================================================================
  // VIEW 2: SOLAR 3D — EARTH AT CENTER (0 LY) + RADIO BUBBLE + RADAR SWEEP
  // ==========================================================================
  _drawLocalSolar3D(ctx, w, h, snapshot, target, astro) {
    const cx = w * 0.5;
    const cy = h * 0.54;
    const diskR = Math.max(36, Math.min(w * 0.44, h * 0.40));
    const maxLy = this.localScaleLy;
    const cyaw = Math.cos(this.localYaw);
    const syaw = Math.sin(this.localYaw);
    const cp = Math.cos(this.localPitch);
    const sp = Math.sin(this.localPitch);

    const project3D = (xLy, yLy, zLy) => {
      const nx = xLy / maxLy;
      const ny = yLy / maxLy;
      const nz = zLy / maxLy;
      const rx = nx * cyaw - ny * syaw;
      const ry = nx * syaw + ny * cyaw;
      const persp = 1 / (1 + ry * cp * 0.28);
      return {
        x: cx + rx * diskR * persp,
        y: cy + (ry * sp - nz * cp) * diskR * persp,
        depth: ry,
        persp,
      };
    };

    // Subtle 80s rotating astrogation radar sweep wedge on Z=0 galactic plane
    const sweepAng = (this._simTime * 0.72) % (Math.PI * 2);
    const pOrigin = project3D(0, 0, 0);
    const pSweepEnd = project3D(Math.cos(sweepAng) * maxLy, Math.sin(sweepAng) * maxLy, 0);
    const pSweepTrail = project3D(Math.cos(sweepAng - 0.32) * maxLy, Math.sin(sweepAng - 0.32) * maxLy, 0);
    ctx.fillStyle = 'rgba(0, 216, 255, 0.055)';
    ctx.beginPath();
    ctx.moveTo(pOrigin.x, pOrigin.y);
    ctx.lineTo(pSweepTrail.x, pSweepTrail.y);
    ctx.lineTo(pSweepEnd.x, pSweepEnd.y);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 216, 255, 0.30)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(pOrigin.x, pOrigin.y);
    ctx.lineTo(pSweepEnd.x, pSweepEnd.y);
    ctx.stroke();

    // Concentric light-year rings
    const ringSteps = maxLy <= 60 ? [10, 25, 50] : maxLy <= 150 ? [25, 50, 100] : [50, 100, 200, 300];
    for (const rLy of ringSteps) {
      if (rLy > maxLy * 1.04) continue;
      ctx.strokeStyle = 'rgba(27, 45, 68, 0.72)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      for (let a = 0; a <= 72; a++) {
        const ang = (a / 72) * Math.PI * 2;
        const p = project3D(Math.cos(ang) * rLy, Math.sin(ang) * rLy, 0);
        if (a === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();

      const lblP = project3D(0, rLy, 0);
      ctx.fillStyle = COLORS.dim;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.fillText(`${rLy} LY`, lblP.x + 3, lblP.y + 3);
    }

    // HUMAN RADIO BUBBLE (~90 LY — 1936 high-power TV signals)
    if (HUMAN_RADIO_BUBBLE_LY <= maxLy * 1.18) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 176, 0, 0.46)';
      ctx.lineWidth = 1.05;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      for (let a = 0; a <= 72; a++) {
        const ang = (a / 72) * Math.PI * 2;
        const p = project3D(Math.cos(ang) * HUMAN_RADIO_BUBBLE_LY, Math.sin(ang) * HUMAN_RADIO_BUBBLE_LY, 0);
        if (a === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.restore();

      const rbLbl = project3D(-HUMAN_RADIO_BUBBLE_LY * 0.72, -HUMAN_RADIO_BUBBLE_LY * 0.72, 0);
      ctx.fillStyle = 'rgba(255, 185, 64, 0.82)';
      ctx.font = '7px "JetBrains Mono", monospace';
      ctx.fillText('90 LY RADIO BUBBLE', rbLbl.x - 36, rbLbl.y - 3);
    }

    // Principal Galactic axes + Core pointer
    ctx.strokeStyle = 'rgba(35, 55, 82, 0.55)';
    ctx.lineWidth = 0.8;
    for (let k = 0; k < 4; k++) {
      const ang = (k * Math.PI) / 2;
      const p1 = project3D(Math.cos(ang) * maxLy, Math.sin(ang) * maxLy, 0);
      ctx.beginPath();
      ctx.moveTo(pOrigin.x, pOrigin.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    const coreArrow = project3D(maxLy * 1.04, 0, 0);
    ctx.fillStyle = COLORS.amber;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText('→ GALACTIC CORE (26.7k LY)', clamp(coreArrow.x - 45, 6, w - 122), clamp(coreArrow.y, 28, h - 18));

    // Famous nearby reference stars
    for (const s of LOCAL_3D_STARS) {
      if (s.dLy > maxLy * 1.08) continue;
      const c = galacticCartesian(s.l, s.b, s.dLy);
      const pStar = project3D(c.x, c.y, c.z);
      const pBase = project3D(c.x, c.y, 0);

      ctx.strokeStyle = 'rgba(130, 165, 210, 0.28)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(pBase.x, pBase.y);
      ctx.lineTo(pStar.x, pStar.y);
      ctx.stroke();

      ctx.fillStyle = 'rgba(205, 228, 255, 0.72)';
      ctx.fillRect(pStar.x - 1.5, pStar.y - 1.5, 3, 3);
      this._hitTargets.push({ x: pStar.x, y: pStar.y, r: 7, text: `${s.name} · ${s.dLy.toFixed(1)} LY (${s.note})` });

      if (w > 240 && (s.name === 'SIRIUS' || s.name === 'PROXIMA' || s.name === 'TRAPPIST-1' || w > 400)) {
        ctx.fillStyle = 'rgba(165, 192, 224, 0.65)';
        ctx.font = '7px "JetBrains Mono", monospace';
        ctx.fillText(`${s.name} ${s.dLy.toFixed(0)}LY`, pStar.x + 4, pStar.y + 2);
      }
    }

    // Visited TESS hunt stars in real 3D (clickable!)
    const visited = Array.isArray(snapshot?.visited) ? snapshot.visited : [];
    for (const v of visited) {
      const g = equatorialToGalactic(v.raDeg, v.decDeg);
      const dLy = v.distPc ? v.distPc * LY_PER_PC : null;
      if (g.l === null || dLy === null || dLy > maxLy * 1.15) continue;
      const c = galacticCartesian(g.l, g.b, dLy);
      const pStar = project3D(c.x, c.y, c.z);
      const pBase = project3D(c.x, c.y, 0);
      const col = statusColor(v.status);

      ctx.strokeStyle = 'rgba(0, 216, 255, 0.22)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(pBase.x, pBase.y);
      ctx.lineTo(pStar.x, pStar.y);
      ctx.stroke();

      ctx.fillStyle = col;
      ctx.fillRect(pStar.x - 1.8, pStar.y - 1.8, 3.6, 3.6);
      this._hitTargets.push({
        x: pStar.x,
        y: pStar.y,
        r: 8,
        ticId: v.ticId,
        runId: v.runId || '',
        text: `${v.label || `TIC ${v.ticId}`} · ${dLy.toFixed(1)} LY · ${v.status} [CLICK]`,
      });
    }

    // EARTH / SOL ORIGIN BEACON
    const solPulse = 5 + 1.8 * Math.sin(this._simTime * 3.2);
    ctx.strokeStyle = 'rgba(0, 216, 255, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(pOrigin.x, pOrigin.y, solPulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(pOrigin.x, pOrigin.y, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLORS.cyan;
    ctx.font = 'bold 8px "JetBrains Mono", monospace';
    ctx.fillText('⊕ EARTH / SOL', pOrigin.x + 8, pOrigin.y + 3);
    this._hitTargets.push({ x: pOrigin.x, y: pOrigin.y, r: 9, text: '⊕ EARTH / SOL · 0.0 LY · Voyager 1 is 0.0026 LY away' });

    // Glowing sightline laser from EARTH -> Active Target Star
    if (astro.galL !== null && astro.galB !== null) {
      const vec = this._curLocalVec;
      const actualDist = Math.hypot(vec.x, vec.y, vec.z);
      const clampedScale = actualDist > maxLy * 1.05 ? (maxLy * 1.05) / actualDist : 1;
      const px = vec.x * clampedScale;
      const py = vec.y * clampedScale;
      const pz = vec.z * clampedScale;
      const pTarget = project3D(px, py, pz);
      const pBase = project3D(px, py, 0);
      const col = statusColor(target?.status);

      ctx.save();
      ctx.strokeStyle = 'rgba(0, 255, 157, 0.76)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(pOrigin.x, pOrigin.y);
      ctx.lineTo(pTarget.x, pTarget.y);
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = 'rgba(0, 255, 157, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pBase.x, pBase.y);
      ctx.lineTo(pTarget.x, pTarget.y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(0, 255, 157, 0.65)';
      ctx.fillRect(pBase.x - 1.5, pBase.y - 1.5, 3, 3);

      ctx.strokeStyle = col;
      ctx.lineWidth = 1.3;
      ctx.strokeRect(pTarget.x - 5.5, pTarget.y - 5.5, 11, 11);
      ctx.fillStyle = col;
      ctx.fillRect(pTarget.x - 2.5, pTarget.y - 2.5, 5, 5);

      const dLabel = astro.distLy !== null ? `${astro.distLy.toFixed(1)} LY · ${astro.photonYearLabel}` : 'EST';
      ctx.fillStyle = col;
      ctx.font = 'bold 8px "JetBrains Mono", monospace';
      ctx.fillText(`${astro.starName} (${dLabel})`, clamp(pTarget.x + 8, 6, w - 150), clamp(pTarget.y - 5, 34, h - 18));
    }

    ctx.fillStyle = COLORS.muted;
    ctx.font = '8px "JetBrains Mono", monospace';
    ctx.fillText(`SOLAR NEIGHBORHOOD · RADIUS ${Math.round(maxLy)} LY`, 6, h - 5);
    const rTxt = 'DRAG 3D · CLICK STAR · WHEEL';
    ctx.fillStyle = COLORS.dim;
    ctx.fillText(rTxt, Math.max(195, w - ctx.measureText(rTxt).width - 6), h - 5);
  }

  // ==========================================================================
  // VIEW 3: MILKY WAY (100,000 LY GALAXY + SATELLITES + TESS BUBBLE LOUPE)
  // ==========================================================================
  _drawMilkyWay(ctx, w, h, target, astro) {
    const baseR = Math.max(40, Math.min(w * 0.42, h * 0.38));
    const z = this.galaxyZoom;
    const zoomFrac = clamp((z - 1) / 3.2, 0, 1);
    const solNormY = 0.533;
    const focusY = solNormY * zoomFrac;

    const toScreen = (gx, gy) => ({
      x: w * 0.5 + gx * baseR * z,
      y: h * 0.52 + (gy - focusY) * baseR * z,
    });

    const core = toScreen(0, 0);
    const sol = toScreen(0, solNormY);

    // Galactic disk glow
    const diskGrad = ctx.createRadialGradient(core.x, core.y, 2, core.x, core.y, baseR * z * 1.05);
    diskGrad.addColorStop(0, 'rgba(255, 206, 128, 0.22)');
    diskGrad.addColorStop(0.28, 'rgba(92, 148, 224, 0.11)');
    diskGrad.addColorStop(0.75, 'rgba(38, 72, 128, 0.05)');
    diskGrad.addColorStop(1, 'rgba(5, 7, 10, 0)');
    ctx.fillStyle = diskGrad;
    ctx.beginPath();
    ctx.arc(core.x, core.y, baseR * z * 1.05, 0, Math.PI * 2);
    ctx.fill();

    // 100k LY outer disk & Sol's 26,670 LY orbital path
    ctx.strokeStyle = 'rgba(27, 42, 64, 0.85)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(core.x, core.y, baseR * z, 0, Math.PI * 2);
    ctx.stroke();

    ctx.save();
    ctx.strokeStyle = 'rgba(0, 216, 255, 0.22)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(core.x, core.y, solNormY * baseR * z, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Spiral star cloud
    for (let i = 0; i < MILKY_WAY_CLOUD.length; i++) {
      const p = MILKY_WAY_CLOUD[i];
      const sp = toScreen(p.x, p.y);
      if (sp.x < -2 || sp.x > w + 2 || sp.y < -2 || sp.y > h + 2) continue;
      ctx.fillStyle = p.warm
        ? `rgba(255, 204, 132, ${p.alpha})`
        : `rgba(148, 198, 255, ${p.alpha})`;
      ctx.fillRect(sp.x, sp.y, p.size, p.size);
    }

    // Satellite dwarf galaxies (LMC & SMC) outside the rim when unzoomed
    if (z < 1.55) {
      for (const sat of [
        { name: 'LMC 163k LY', x: -1.16, y: 0.72, r: 6 },
        { name: 'SMC 200k LY', x: -1.04, y: 0.96, r: 4 },
      ]) {
        const pt = toScreen(sat.x, sat.y);
        if (pt.x > 6 && pt.x < w - 16 && pt.y > 26 && pt.y < h - 18) {
          ctx.fillStyle = 'rgba(182, 136, 255, 0.20)';
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, sat.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(198, 165, 255, 0.70)';
          ctx.font = '6.5px "JetBrains Mono", monospace';
          ctx.fillText(sat.name, pt.x + sat.r + 3, pt.y + 2);
          this._hitTargets.push({ x: pt.x, y: pt.y, r: 9, text: `${sat.name} · Satellite dwarf galaxy orbiting Milky Way` });
        }
      }
      // Bearing arrow to Andromeda M31
      ctx.fillStyle = 'rgba(198, 165, 255, 0.65)';
      ctx.font = '7px "JetBrains Mono", monospace';
      ctx.fillText('↗ M31 ANDROMEDA (2.54M LY)', Math.max(8, w - 134), 38);
    }

    // Spiral arm callouts
    if (w > 240) {
      ctx.fillStyle = 'rgba(130, 158, 192, 0.65)';
      ctx.font = '7px "JetBrains Mono", monospace';
      for (const a of [
        { label: 'PERSEUS ARM', x: 0.42, y: 0.62 },
        { label: 'SCUTUM-CENTAURUS', x: -0.58, y: -0.35 },
        { label: 'SAGITTARIUS ARM', x: 0.36, y: -0.45 },
        { label: 'ORION SPUR', x: -0.26, y: 0.56 },
      ]) {
        const pt = toScreen(a.x, a.y);
        if (pt.x > 6 && pt.x < w - 65 && pt.y > 28 && pt.y < h - 22) {
          ctx.fillText(a.label, pt.x, pt.y);
        }
      }
    }

    // Galactic Core (Sgr A*)
    ctx.fillStyle = '#FFE4A8';
    ctx.beginPath();
    ctx.arc(core.x, core.y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 202, 110, 0.9)';
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText('SGR A* CORE', core.x + 6, core.y + 3);
    this._hitTargets.push({ x: core.x, y: core.y, r: 9, text: 'SGR A* · Supermassive Black Hole (26,670 LY from Earth)' });

    // Sol orbital velocity tangent arrow (230 km/s clockwise)
    ctx.strokeStyle = 'rgba(0, 216, 255, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sol.x, sol.y);
    ctx.lineTo(sol.x + 22, sol.y);
    ctx.lineTo(sol.x + 18, sol.y - 3);
    ctx.stroke();

    // TESS Local Hunt Bubble (~300 LY around Sol = 0.3% of Milky Way!)
    const bubblePx = Math.max(7, Math.min(28, 7 + (z - 1) * 4.8));
    const pulse = bubblePx + 2.2 * Math.sin(this._simTime * 3.0);
    ctx.strokeStyle = 'rgba(0, 255, 157, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(sol.x, sol.y, pulse, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(0, 255, 157, 0.14)';
    ctx.beginPath();
    ctx.arc(sol.x, sol.y, bubblePx, 0, Math.PI * 2);
    ctx.fill();

    const lRad = this._curGalL * DEG2RAD;
    const vx = Math.sin(lRad);
    const vy = -Math.cos(lRad);
    const vecLen = bubblePx + 20;
    ctx.strokeStyle = COLORS.cyan;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(sol.x, sol.y);
    ctx.lineTo(sol.x + vx * vecLen, sol.y + vy * vecLen);
    ctx.stroke();
    ctx.fillStyle = statusColor(target?.status);
    ctx.fillRect(sol.x + vx * vecLen - 2, sol.y + vy * vecLen - 2, 4, 4);

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(sol.x, sol.y, 2.2, 0, Math.PI * 2);
    ctx.fill();
    this._hitTargets.push({ x: sol.x, y: sol.y, r: 11, text: '⊕ EARTH / SOL · 26,670 LY from Core · Orbit 230 km/s · TESS Bubble = ~300 LY (0.3%)' });

    const callX = clamp(sol.x + bubblePx + 10, 8, w - 135);
    const callY = clamp(sol.y + 4, 34, h - 28);
    ctx.fillStyle = COLORS.green;
    ctx.font = 'bold 8px "JetBrains Mono", monospace';
    ctx.fillText('⊕ EARTH / TESS BUBBLE', callX, callY);
    ctx.fillStyle = COLORS.secondary;
    ctx.font = '7px "JetBrains Mono", monospace';
    ctx.fillText('~300 LY (0.3% OF GALAXY)', callX, callY + 10);

    // 80s Magnifier Inset Loupe (bottom-right) when unzoomed, magnifying the 0.3% TESS bubble!
    if (z < 1.8 && w > 280 && h > 160) {
      const lr = 24;
      const lx = w - lr - 10;
      const ly = h - lr - 18;
      ctx.fillStyle = 'rgba(5, 8, 13, 0.92)';
      ctx.strokeStyle = 'rgba(0, 255, 157, 0.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(lx, ly, lr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Zoomed Sol + 90 LY radio ring + Target Star bearing inside loupe
      ctx.strokeStyle = 'rgba(255, 176, 0, 0.45)';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.arc(lx, ly, lr * 0.48, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      const dFrac = clamp((astro.distLy ?? 70) / 220, 0.18, 0.88);
      const tx = lx + vx * lr * dFrac;
      const ty = ly + vy * lr * dFrac;
      ctx.strokeStyle = COLORS.cyan;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(lx - 1, ly - 1, 2, 2);
      ctx.fillStyle = statusColor(target?.status);
      ctx.fillRect(tx - 2, ty - 2, 4, 4);

      ctx.fillStyle = COLORS.green;
      ctx.font = '6.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('300 LY LOUPE', lx, ly - lr - 3);
      ctx.textAlign = 'left';
    }

    const dStr = astro.distLy !== null ? `${astro.distLy.toFixed(0)} LY` : '~70 LY';
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText(`STAR: ${dStr}  |  MILKY WAY: 100k LY  |  UNIVERSE: 93B LY`, 6, h - 5);
  }

  // ==========================================================================
  // VIEW 4: COSMOS — LOGARITHMIC POWERS-OF-10 UNIVERSE LADDER (EARTH -> 93B LY)
  // ==========================================================================
  _drawCosmosLadder(ctx, w, h, target, astro) {
    const cx = w * 0.5;
    const cy = h * 0.53;
    const maxR = Math.max(40, Math.min(w * 0.44, h * 0.40));
    // Logarithmic range: 10^-3 LY (Voyager 1 = 0.0026 LY) to 10^11 LY (Observable Universe radius = 4.65e10 LY)
    const minLog = -3.0;
    const maxLog = 11.0;
    const logToR = (logVal) => clamp((logVal - minLog) / (maxLog - minLog), 0.04, 1.0) * maxR;

    // Subtle deep-cosmos outer halo
    const bgGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, maxR * 1.06);
    bgGrad.addColorStop(0, 'rgba(0, 216, 255, 0.08)');
    bgGrad.addColorStop(0.35, 'rgba(0, 255, 157, 0.05)');
    bgGrad.addColorStop(0.70, 'rgba(130, 120, 255, 0.04)');
    bgGrad.addColorStop(1, 'rgba(255, 80, 140, 0.05)');
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, maxR * 1.04, 0, Math.PI * 2);
    ctx.fill();

    // Glowing emerald TESS Exoplanet Hunt Band (10 LY .. 350 LY)
    const rTessIn = logToR(Math.log10(10));
    const rTessOut = logToR(Math.log10(350));
    ctx.strokeStyle = 'rgba(0, 255, 157, 0.18)';
    ctx.lineWidth = Math.max(4, rTessOut - rTessIn);
    ctx.beginPath();
    ctx.arc(cx, cy, (rTessIn + rTessOut) * 0.5, 0, Math.PI * 2);
    ctx.stroke();

    // Powers-of-10 concentric logarithmic rings
    const decTicks = [
      { exp: -2, lbl: '10⁻²' },
      { exp: 0, lbl: '1 LY' },
      { exp: 2, lbl: '100 LY' },
      { exp: 5, lbl: '100k LY' },
      { exp: 7, lbl: '10M LY' },
      { exp: 9, lbl: '1B LY' },
      { exp: 11, lbl: '93B LY' },
    ];
    for (const tk of decTicks) {
      const r = logToR(tk.exp);
      ctx.strokeStyle = tk.exp === 2 ? 'rgba(0, 255, 157, 0.42)' : tk.exp === 11 ? 'rgba(255, 107, 157, 0.55)' : 'rgba(27, 45, 68, 0.72)';
      ctx.lineWidth = tk.exp === 11 ? 1.2 : 0.85;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();

      if (w > 220) {
        ctx.fillStyle = tk.exp === 11 ? '#FF6B9D' : tk.exp === 2 ? COLORS.green : COLORS.dim;
        ctx.font = '7px "JetBrains Mono", monospace';
        ctx.fillText(tk.lbl, cx + 3, cy - r + 8);
      }
    }

    // Cosmic milestones plotted on exact log10(LY) rings
    for (const m of COSMOS_MILESTONES) {
      const r = logToR(Math.log10(m.distLy));
      const x = cx + Math.cos(m.ang) * r;
      const y = cy + Math.sin(m.ang) * r;
      ctx.fillStyle = m.color;
      ctx.fillRect(x - 2, y - 2, 4, 4);
      this._hitTargets.push({ x, y, r: 9, text: `${m.name} (${formatLyCompact(m.distLy)}) · ${m.note}` });

      if (w > 240) {
        ctx.fillStyle = m.color;
        ctx.font = '7px "JetBrains Mono", monospace';
        const alignRight = Math.cos(m.ang) < -0.2;
        ctx.textAlign = alignRight ? 'right' : 'left';
        ctx.fillText(m.name, x + (alignRight ? -5 : 5), y + 2.5);
        ctx.textAlign = 'left';
      }
    }

    // Center EARTH / HUMANITY origin
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.fill();
    this._hitTargets.push({ x: cx, y: cy, r: 8, text: '⊕ EARTH · Center of our observable horizon (0 LY)' });

    // Live glowing pin for the currently scanned TESS star!
    const rStar = logToR(this._curLogDist);
    const starAng = (this._curGalL * DEG2RAD) - Math.PI * 0.5;
    const sx = cx + Math.cos(starAng) * rStar;
    const sy = cy + Math.sin(starAng) * rStar;
    const col = statusColor(target?.status);
    const pulse = 5 + 2.5 * Math.sin(this._simTime * 4.0);

    ctx.strokeStyle = col;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(sx, sy, pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.fillRect(sx - 2.5, sy - 2.5, 5, 5);

    const dText = astro.distLy !== null ? `${astro.distLy.toFixed(1)} LY` : '~70 LY';
    ctx.fillStyle = COLORS.green;
    ctx.font = 'bold 7.5px "JetBrains Mono", monospace';
    ctx.fillText(`★ ${astro.starName} (${dText})`, clamp(sx + 8, 6, w - 140), clamp(sy - 6, 30, h - 18));

    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText('POWERS-OF-10 LOG SCALE: EARTH → VOYAGER → TESS → MILKY WAY → 93B LY UNIVERSE', 6, h - 5);
  }

  _findHoveredTarget() {
    if (!this.pointerPx) return null;
    let best = null;
    let bestD = Infinity;
    for (const t of this._hitTargets) {
      const d = Math.hypot(t.x - this.pointerPx.x, t.y - this.pointerPx.y);
      if (d <= t.r && d < bestD) {
        bestD = d;
        best = t;
      }
    }
    return best;
  }

  _updateHoverTooltip(ctx, w, h) {
    if (!this.hoverTipEl || !this.pointerPx || this.dragging) {
      this.hoverTipEl?.classList.add('hidden');
      if (this.canvasWrap && !this.dragging) this.canvasWrap.style.cursor = 'grab';
      return;
    }
    const best = this._findHoveredTarget();
    if (!best) {
      this.hoverTipEl.classList.add('hidden');
      if (this.canvasWrap) this.canvasWrap.style.cursor = 'grab';
      return;
    }

    if (this.canvasWrap) {
      this.canvasWrap.style.cursor = best.ticId ? 'pointer' : 'crosshair';
    }

    ctx.strokeStyle = best.ticId ? COLORS.green : COLORS.cyan;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(best.x, best.y, 6.5, 0, Math.PI * 2);
    ctx.stroke();

    this.hoverTipEl.textContent = best.text;
    this.hoverTipEl.classList.remove('hidden');
    const tipW = this.hoverTipEl.offsetWidth || 160;
    const tx = clamp(best.x + 10, 6, Math.max(6, w - tipW - 6));
    const ty = clamp(best.y - 22, 26, Math.max(26, h - 26));
    this.hoverTipEl.style.left = `${tx}px`;
    this.hoverTipEl.style.top = `${ty}px`;
  }

  _renderCamCcdMatrix(activeCam, activeCcd) {
    if (!this.camGridEl) return;
    const key = `${activeCam}_${activeCcd}`;
    if (this.camGridEl.dataset.key === key) return;
    this.camGridEl.dataset.key = key;

    let html = '';
    for (let c = 1; c <= 4; c++) {
      for (let d = 1; d <= 4; d++) {
        const cls = (c === activeCam && d === activeCcd)
          ? 'cam-cell ccd-active'
          : (c === activeCam ? 'cam-cell cam-row-active' : 'cam-cell');
        html += `<span class="${cls}" title="CAM ${c} · CCD ${d}"></span>`;
      }
    }
    this.camGridEl.innerHTML = html;
  }

  _renderSectorChips(target, sectors, activeSectorIdx) {
    if (!this.sectorChipsEl) return;
    const holdoutSec = target?.deepVet?.holdout?.holdoutSector ?? target?.deepVet?.holdout?.sector ?? null;
    const skipped = Array.isArray(target?.skippedDvSectors) ? target.skippedDvSectors : [];
    const key = `${target?.ticId}|${activeSectorIdx}|${sectors.map((s) => s.sector).join(',')}|${skipped.join(',')}`;
    if (this._lastRenderedChipsKey === key) return;
    this._lastRenderedChipsKey = key;

    let html = '';
    sectors.forEach((sec, idx) => {
      const exp = safeNum(sec.exposureDays, null);
      const isExt = exp !== null && exp > 35;
      const isHoldout = holdoutSec !== null && Number(sec.sector) === Number(holdoutSec);
      const cls = [
        'sec-chip',
        idx === activeSectorIdx ? 'active' : '',
        isExt ? 'ext-sector' : '',
        isHoldout ? 'holdout-sec' : '',
      ].filter(Boolean).join(' ');
      const extTag = isExt ? ' 2×' : '';
      const tip = `Sector ${sec.sector} · CAM ${sec.camera ?? '?'} CCD ${sec.ccd ?? '?'}${exp ? ` · ${exp.toFixed(1)}d` : ''}${isExt ? ' (Extended Double-Length Sector)' : ''}`;
      html += `<button type="button" class="${cls}" data-sec-idx="${idx}" title="${escapeHtml(tip)}">S${sec.sector}${extTag}</button>`;
    });

    for (const sk of skipped) {
      html += `<span class="sec-chip skipped-dv" title="Multi-sector DV-only MAST row (0 _lc.fits)">S${escapeHtml(sk)} DV</span>`;
    }

    if (!html) {
      html = '<span class="muted">NO SECTORS</span>';
    }
    this.sectorChipsEl.innerHTML = html;
    this.sectorChipsEl.querySelectorAll('button[data-sec-idx]').forEach((btn) => {
      btn.addEventListener('click', () => this.onSelectSector(Number(btn.dataset.secIdx)));
    });
  }
}

function formatLyCompact(ly) {
  if (ly < 0.01) return `${ly.toFixed(4)} LY`;
  if (ly < 1000) return `${ly.toFixed(1)} LY`;
  if (ly < 1e6) return `${(ly / 1e3).toFixed(1)}k LY`;
  if (ly < 1e9) return `${(ly / 1e6).toFixed(2)}M LY`;
  return `${(ly / 1e9).toFixed(1)}B LY`;
}
