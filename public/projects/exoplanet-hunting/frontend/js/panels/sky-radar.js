// ============================================================================
// Exoplanet.md — Panel A: Cinema-Grade 3D WebGL2 Star Map & Cosmic Radar
// 4 Smooth Cosmic Reference Frames:
//   [ALL-SKY]   True 3D WebGL2 Celestial Glass Globe + Volumetric Milky Way
//               + 1,800+ Spectral HDR Stars + 7 Constellations + SLERP Slew
//   [SOLAR 3D]  True 3D Earth-Centered Neighborhood (0–350 LY) + Translucent
//               Fresnel 90 LY Radio Bubble Sphere + Drop-Stalks + Sightline Beam
//   [MILKY WAY] True 3D 14,000-Star Tilted Barred Spiral Galaxy + LMC/SMC
//               Satellites + Emerald 3D TESS Bubble + Interactive 3D Orbit
//   [COSMOS]    Logarithmic Powers-of-10 Universe Ladder over WebGL2 Void
// ============================================================================

import { computeStarTelemetry, equatorialToGalactic } from '../astro-calc.js';
import { COLORS, clamp, escapeHtml, fmtNum, safeNum, setupHiDPICanvas, statusColor } from '../constants.js';
import { WebGLStarMap3D, hexToRgb01, raDecToUnit3 } from '../webgl-starmap3d.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const LY_PER_PC = 3.26156;
const HUMAN_RADIO_BUBBLE_LY = 90; // 1936 high-power Earth TV -> 2026 = 90 LY
const A_NGP = 192.85948 * DEG2RAD;
const D_NGP = 27.12825 * DEG2RAD;
const L_NCP = 122.93192 * DEG2RAD;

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
  { name: 'VOYAGER 1', distLy: 0.0026, ang: -2.4, color: '#38BDF8', note: 'Farthest human spacecraft (25B km)' },
  { name: 'PROXIMA CEN', distLy: 4.24, ang: -0.9, color: '#B0D4FF', note: 'Nearest star to Earth' },
  { name: '90 LY RADIO', distLy: 90, ang: 0.65, color: '#F59E0B', note: '1936 Earth TV broadcast frontier' },
  { name: 'TESS BUBBLE', distLy: 300, ang: 2.15, color: '#22C55E', note: 'Our exoplanet hunt radius (~0.3% of Milky Way)' },
  { name: 'SGR A* CORE', distLy: 26670, ang: -1.65, color: '#F59E0B', note: 'Center of our Milky Way galaxy' },
  { name: 'MILKY WAY', distLy: 100000, ang: 0.08, color: '#8CC4FF', note: '~200–400 billion stars' },
  { name: 'ANDROMEDA M31', distLy: 2.54e6, ang: 1.45, color: '#C6A5FF', note: 'Nearest major spiral galaxy' },
  { name: 'LANIAKEA', distLy: 5.2e8, ang: -2.9, color: '#9EA8FF', note: 'Our home galaxy supercluster' },
  { name: 'UNIVERSE', distLy: 4.65e10, ang: -0.35, color: '#FF6B9D', note: 'Observable cosmos radius (93B LY across · ~2T galaxies)' },
];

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

export class SkyRadarPanel {
  constructor(onSelectSector, onSelectTarget) {
    this.glCanvas = document.getElementById('canvas-sky-gl');
    this.canvas = document.getElementById('canvas-sky-radar');
    this.canvasWrap = document.getElementById('sky-canvas-wrap');
    this.modeTabs = document.getElementById('sky-mode-tabs');
    this.projToggleEl = document.getElementById('sky-allsky-proj');
    this.camCcdLabel = document.getElementById('sky-cam-ccd');
    this.coordsEl = document.getElementById('sky-coords');
    this.tmagEl = document.getElementById('sky-tmag');
    this.hoverTipEl = document.getElementById('sky-hover-tip');
    this.camGridEl = document.getElementById('cam-ccd-grid');
    this.sectorChipsEl = document.getElementById('sky-sector-chips');
    this.onSelectSector = onSelectSector || (() => {});
    this.onSelectTarget = onSelectTarget || null;

    this.gl3d = this.glCanvas ? new WebGLStarMap3D(this.glCanvas, CONSTELLATION_FIGURES, ALLSKY_LANDMARKS) : null;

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

    // Mode 1: All-Sky 3D Celestial Globe + Classic 2D Mollweide Switcher
    this.allSkyProjection = this.gl3d?.ready ? '3d' : '2d';
    this.allSkyYaw = Math.PI;
    this.allSkyPitch = -0.35;
    this.targetAllSkyYaw = null;
    this.targetAllSkyPitch = null;
    this.velAllSkyYaw = 0;
    this.velAllSkyPitch = 0;
    this.allSkyZoom = 1.0;
    this.targetAllSkyZoom = 1.0;

    // Classic 2D Mollweide pan & zoom state
    this.centerRa = 180;
    this.targetCenterRa = null;
    this.velRa = 0;
    this.allSkyZoom2D = 1.0;
    this.targetAllSkyZoom2D = 1.0;

    // Mode 2: Solar 3D interactive camera
    this.localYaw = 0.62;
    this.localPitch = 0.56;
    this.targetLocalYaw = null;
    this.velLocalYaw = 0;
    this.velLocalPitch = 0;
    this.localScaleLy = 110;
    this.targetLocalScaleLy = 110;
    this.localManualZoom = false;
    this._curLocalVec = { x: 0, y: 0, z: 0 };

    // Mode 3: 3D Tilted Milky Way interactive camera
    this.galaxyYaw = Math.PI * 0.52;
    this.galaxyPitch = 0.72;
    this.velGalYaw = 0;
    this.velGalPitch = 0;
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
    this._placedLabels = [];
    this._lastRenderedChipsKey = '';

    this._bindEvents();
  }

  _bindEvents() {
    this.modeTabs?.querySelectorAll('button[data-sky-mode]').forEach((btn) => {
      btn.addEventListener('click', () => this.setMode(btn.dataset.skyMode));
    });

    if (this.projToggleEl) {
      this.projToggleEl.addEventListener('pointerdown', (e) => e.stopPropagation());
      this.projToggleEl.querySelectorAll('button[data-sky-proj]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.setAllSkyProjection(btn.dataset.skyProj);
        });
      });
      this._syncProjToggleUI();
    }

    const el = this.canvasWrap || this.canvas;
    if (!el) return;

    el.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this._pointerMoved = 0;
      this.targetAllSkyYaw = null;
      this.targetAllSkyPitch = null;
      this.targetCenterRa = null;
      this.targetLocalYaw = null;
      this.velAllSkyYaw = 0;
      this.velAllSkyPitch = 0;
      this.velRa = 0;
      this.velLocalYaw = 0;
      this.velLocalPitch = 0;
      this.velGalYaw = 0;
      this.velGalPitch = 0;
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
        if (this.allSkyProjection === '2d') {
          const step = (dx * 0.52) / Math.max(0.8, this.allSkyZoom2D);
          this.centerRa = (this.centerRa + step + 360) % 360;
          this.velRa = step;
        } else {
          const dYaw = (-dx * 0.0085) / Math.max(0.8, this.allSkyZoom);
          const dPitch = (dy * 0.0072) / Math.max(0.8, this.allSkyZoom);
          this.allSkyYaw += dYaw;
          this.allSkyPitch = clamp(this.allSkyPitch + dPitch, -1.32, 1.32);
          this.velAllSkyYaw = dYaw;
          this.velAllSkyPitch = dPitch;
        }
      } else if (this.mode === 'local3d') {
        const dYaw = -dx * 0.0105;
        const dPitch = dy * 0.0085;
        this.localYaw += dYaw;
        this.localPitch = clamp(this.localPitch + dPitch, 0.14, 1.42);
        this.velLocalYaw = dYaw;
        this.velLocalPitch = dPitch;
      } else if (this.mode === 'galaxy') {
        const dYaw = -dx * 0.0095;
        const dPitch = dy * 0.0082;
        this.galaxyYaw += dYaw;
        this.galaxyPitch = clamp(this.galaxyPitch + dPitch, 0.22, 1.48);
        this.velGalYaw = dYaw;
        this.velGalPitch = dPitch;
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
        if (this.allSkyProjection === '2d') {
          this.targetAllSkyZoom2D = clamp(this.targetAllSkyZoom2D * factor, 1.0, 2.6);
        } else {
          this.targetAllSkyZoom = clamp(this.targetAllSkyZoom * factor, 0.78, 2.5);
        }
      } else if (this.mode === 'local3d') {
        this.localManualZoom = true;
        const factor = e.deltaY > 0 ? 1.12 : 0.89;
        this.targetLocalScaleLy = clamp(this.targetLocalScaleLy * factor, 18, 420);
      } else if (this.mode === 'galaxy') {
        const factor = e.deltaY > 0 ? 0.88 : 1.14;
        this.targetGalaxyZoom = clamp(this.targetGalaxyZoom * factor, 0.72, 4.2);
      }
    }, { passive: false });

    el.addEventListener('dblclick', () => {
      if (this.mode === 'allsky') {
        if (this.allSkyProjection === '2d') {
          this.targetCenterRa = this._slewTo ? this._slewTo.ra : 180;
          this.targetAllSkyZoom2D = 1.0;
        } else {
          if (this._slewTo) {
            this.targetAllSkyYaw = this._slewTo.ra * DEG2RAD;
            this.targetAllSkyPitch = clamp(this._slewTo.dec * DEG2RAD, -1.15, 1.15);
          }
          this.targetAllSkyZoom = 1.0;
        }
      } else if (this.mode === 'local3d') {
        this.localManualZoom = false;
        this.targetLocalYaw = 0.62;
        this.localPitch = 0.56;
      } else if (this.mode === 'galaxy') {
        this.galaxyYaw = Math.PI * 0.52;
        this.galaxyPitch = 0.72;
        this.targetGalaxyZoom = this.targetGalaxyZoom > 1.5 ? 1.0 : 3.0;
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
    this._syncProjToggleUI();
  }

  setAllSkyProjection(proj) {
    if (proj !== '2d' && proj !== '3d') return;
    if (proj === '3d' && !this.gl3d?.ready) return;
    if (proj === this.allSkyProjection) return;
    this.allSkyProjection = proj;
    this._modeAnim = 0;
    this.hoverTipEl?.classList.add('hidden');
    if (proj === '2d' && this._curRa !== null) {
      if (Math.abs(wrapDeltaDeg(this._curRa, this.centerRa)) > 112) {
        this.centerRa = this._curRa;
      }
    } else if (proj === '3d' && this._curRa !== null && this._curDec !== null) {
      this.targetAllSkyYaw = (this._curRa * DEG2RAD) - 0.16;
      this.targetAllSkyPitch = clamp(this._curDec * DEG2RAD * 0.82, -1.08, 1.08);
    }
    this._syncProjToggleUI();
  }

  _syncProjToggleUI() {
    if (!this.projToggleEl) return;
    this.projToggleEl.classList.toggle('hidden', this.mode !== 'allsky');
    this.projToggleEl.querySelectorAll('button[data-sky-proj]').forEach((btn) => {
      const active = btn.dataset.skyProj === this.allSkyProjection;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.disabled = btn.dataset.skyProj === '3d' && !this.gl3d?.ready;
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

  /**
   * 2D bounding-box collision culler so projected HUD labels stay crisp & uncluttered.
   * When anchorFlipX is provided, automatically flips to right-aligned left of anchor if right edge clips.
   */
  _drawLabelIfFree(ctx, text, x, y, w, h, color, font = '7px "JetBrains Mono", monospace', align = 'left', anchorFlipX = null) {
    ctx.font = font;
    const tw = ctx.measureText(text).width;
    const th = 9;
    let drawX = x;
    let drawAlign = align;
    let left = drawAlign === 'right' ? drawX - tw : (drawAlign === 'center' ? drawX - tw * 0.5 : drawX);
    if (anchorFlipX !== null && drawAlign === 'left' && left + tw > w - 5) {
      drawX = anchorFlipX;
      drawAlign = 'right';
      left = drawX - tw;
    }
    const top = y - th + 1;
    if (left < 4 || left + tw > w - 4 || top < 24 || top + th > h - 18) return false;
    const pad = 3;
    for (let i = 0; i < this._placedLabels.length; i++) {
      const b = this._placedLabels[i];
      if (left - pad < b.r && left + tw + pad > b.l && top - pad < b.b && top + th + pad > b.t) {
        return false;
      }
    }
    this._placedLabels.push({ l: left, t: top, r: left + tw, b: top + th });

    // Subtle dark halo behind text for crisp legibility over bright HDR star sprites
    ctx.save();
    ctx.textAlign = drawAlign;
    ctx.fillStyle = 'rgba(4, 7, 13, 0.82)';
    ctx.fillText(text, drawX + 0.8, y + 0.8);
    ctx.fillStyle = color;
    ctx.fillText(text, drawX, y);
    ctx.restore();
    return true;
  }

  _drawFooterScrim(ctx, w, h) {
    const grad = ctx.createLinearGradient(0, h - 22, 0, h);
    grad.addColorStop(0, 'rgba(5, 8, 14, 0)');
    grad.addColorStop(0.55, 'rgba(5, 8, 14, 0.72)');
    grad.addColorStop(1, 'rgba(5, 8, 14, 0.90)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, h - 22, w, 22);
  }

  resetTarget() {
    this._lastTargetTic = null;
    this._curRa = null;
    this._curDec = null;
    this._slewFrom = null;
    this._slewTo = null;
    this._slewTrailAlpha = 0;
    this._lockPing = 0;
    this._hitTargets = [];
    this._slewProg = 1;
    this._slewSepDeg = 0;
    this._curLogDist = Math.log10(70);
    this._curGalL = 0;
    this.hoverTipEl?.classList.add('hidden');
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

    // Trigger smooth great-circle slew + automatic 3D globe focus on target switch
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

        if (!this.dragging) {
          // Rotate 3D celestial sphere smoothly so active target sits slightly right-of-center on front hemisphere
          this.targetAllSkyYaw = (ra * DEG2RAD) - 0.16;
          this.targetAllSkyPitch = clamp(dec * DEG2RAD * 0.82, -1.08, 1.08);
          // Smoothly rotate 2D Mollweide central meridian if new star sits close to wrap seam
          if (Math.abs(wrapDeltaDeg(ra, this.centerRa)) > 112) {
            this.targetCenterRa = ra;
          }
        }
      }

      if (!this.localManualZoom && astro.distLy !== null) {
        this.targetLocalScaleLy = clamp(Math.max(48, astro.distLy * 1.48), 32, 340);
      }
      if (!this.dragging && astro.galL !== null) {
        const lRad = astro.galL * DEG2RAD;
        this.targetLocalYaw = lRad + 0.72;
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

    // Smooth 3D camera inertia & easing across all 3D modes
    const lerpK = clamp(dtMs / 150, 0.08, 0.34);

    if (this.targetAllSkyYaw !== null && !this.dragging) {
      const dYaw = wrapDeltaRad(this.targetAllSkyYaw, this.allSkyYaw);
      this.allSkyYaw += dYaw * lerpK * 0.65;
      if (Math.abs(dYaw) < 0.004) {
        this.allSkyYaw = this.targetAllSkyYaw;
        this.targetAllSkyYaw = null;
      }
    } else if (!this.dragging) {
      if (Math.abs(this.velAllSkyYaw) > 0.00015) {
        this.allSkyYaw += this.velAllSkyYaw;
        this.velAllSkyYaw *= 0.91;
      } else if (this.mode === 'allsky') {
        // Gentle slow sidereal drift when idle
        this.allSkyYaw += (dtMs / 1000) * 0.022;
      }
    }

    if (this.targetAllSkyPitch !== null && !this.dragging) {
      const dP = this.targetAllSkyPitch - this.allSkyPitch;
      this.allSkyPitch += dP * lerpK * 0.65;
      if (Math.abs(dP) < 0.004) {
        this.allSkyPitch = this.targetAllSkyPitch;
        this.targetAllSkyPitch = null;
      }
    } else if (!this.dragging && Math.abs(this.velAllSkyPitch) > 0.00015) {
      this.allSkyPitch = clamp(this.allSkyPitch + this.velAllSkyPitch, -1.32, 1.32);
      this.velAllSkyPitch *= 0.90;
    }

    if (this.targetLocalYaw !== null && !this.dragging) {
      const dy = wrapDeltaRad(this.targetLocalYaw, this.localYaw);
      this.localYaw += dy * lerpK * 0.65;
      if (Math.abs(dy) < 0.004) {
        this.localYaw = this.targetLocalYaw;
        this.targetLocalYaw = null;
      }
    } else if (!this.dragging) {
      if (Math.abs(this.velLocalYaw) > 0.00015) {
        this.localYaw += this.velLocalYaw;
        this.velLocalYaw *= 0.91;
      } else if (this.mode === 'local3d') {
        this.localYaw += (dtMs / 1000) * 0.032;
      }
      if (Math.abs(this.velLocalPitch) > 0.00015) {
        this.localPitch = clamp(this.localPitch + this.velLocalPitch, 0.14, 1.42);
        this.velLocalPitch *= 0.90;
      }
    }

    if (!this.dragging) {
      if (Math.abs(this.velGalYaw) > 0.00015) {
        this.galaxyYaw += this.velGalYaw;
        this.velGalYaw *= 0.91;
      } else if (this.mode === 'galaxy') {
        this.galaxyYaw += (dtMs / 1000) * 0.038;
      }
      if (Math.abs(this.velGalPitch) > 0.00015) {
        this.galaxyPitch = clamp(this.galaxyPitch + this.velGalPitch, 0.22, 1.48);
        this.velGalPitch *= 0.90;
      }
    }

    // Classic 2D Mollweide camera easing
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

    this.allSkyZoom += (this.targetAllSkyZoom - this.allSkyZoom) * lerpK;
    this.allSkyZoom2D += (this.targetAllSkyZoom2D - this.allSkyZoom2D) * lerpK;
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

    // Setup 2D HUD overlay canvas
    const res = setupHiDPICanvas(this.canvas);
    if (!res) return;
    const { ctx, w, h } = res;

    this._hitTargets = [];
    this._placedLabels = [];

    const use2DAllSky = this.mode === 'allsky' && (this.allSkyProjection === '2d' || !this.gl3d?.ready);
    if (this.glCanvas) {
      this.glCanvas.style.visibility = use2DAllSky ? 'hidden' : 'visible';
    }

    if (use2DAllSky) {
      ctx.fillStyle = COLORS.obsidian;
      ctx.fillRect(0, 0, w, h);
      this._drawAllSky2D(ctx, w, h, snapshot, target, astro);
    } else if (this.gl3d?.ready) {
      ctx.clearRect(0, 0, w, h);
      if (this.mode === 'allsky') {
        this._renderAllSky3D(ctx, w, h, snapshot, target, astro);
      } else if (this.mode === 'local3d') {
        this._renderLocalSolar3D(ctx, w, h, snapshot, target, astro);
      } else if (this.mode === 'galaxy') {
        this._renderMilkyWay3D(ctx, w, h, target, astro);
      } else {
        this.gl3d.setOrbitCamera(w, h, 0, 0, 2.5, [0, 0, 0], 1.0);
        this.gl3d.renderFrame({ mode: 'cosmos', time: this._simTime });
        this._drawCosmosLadder(ctx, w, h, target, astro);
      }
    } else {
      // Graceful 2D fallback if WebGL2 unavailable
      ctx.fillStyle = COLORS.obsidian;
      ctx.fillRect(0, 0, w, h);
      this._drawCosmosLadder(ctx, w, h, target, astro);
    }

    this._updateHoverTooltip(ctx, w, h);
  }

  // ==========================================================================
  // VIEW 1: TRUE 3D WEBGL2 CELESTIAL SPHERE (ALL-SKY)
  // ==========================================================================
  _renderAllSky3D(ctx, w, h, snapshot, target, astro) {
    const dist = 2.68 / clamp(this.allSkyZoom, 0.78, 2.5);
    this.gl3d.setOrbitCamera(w, h, this.allSkyYaw, this.allSkyPitch, dist, [0, 0, 0], 1.12);

    const dynPts = [];
    const dynLines = [];

    // Visited hunt stars as bright HDR sprites on unit sphere
    const visited = Array.isArray(snapshot?.visited) ? snapshot.visited : [];
    for (const v of visited) {
      const p3 = raDecToUnit3(v.raDeg, v.decDeg);
      const colHex = statusColor(v.status);
      const rgb = hexToRgb01(colHex);
      const isGood = v.status === 'PROMISING' || v.status === 'CANDIDATE' || v.status === 'CONFIRMED';
      dynPts.push(p3[0], p3[1], p3[2], rgb[0], rgb[1], rgb[2], isGood ? 1.0 : 0.78, isGood ? 7.2 : 4.8);

      const pr = this.gl3d.project(p3[0], p3[1], p3[2]);
      if (pr && pr.frontDot > -0.15) {
        const lyTxt = v.distPc ? `${(v.distPc * LY_PER_PC).toFixed(1)} LY` : '—';
        this._hitTargets.push({
          x: pr.x, y: pr.y, r: 8,
          ticId: v.ticId, runId: v.runId || '',
          text: `${v.label || `TIC ${v.ticId}`} · ${lyTxt} · ${v.status} [CLICK]`,
        });
      }
    }

    // Great-Circle SLERP Slew Arc in true 3D on sphere surface
    if (this._slewFrom && this._slewTo && this._slewTrailAlpha > 0.02 && this._slewSepDeg > 1.5) {
      const steps = 28;
      const maxU = easeInOutCubic(this._slewProg);
      let prev = null;
      for (let i = 0; i <= steps; i++) {
        const u = (i / steps) * maxU;
        const sl = slerpRaDec(this._slewFrom.ra, this._slewFrom.dec, this._slewTo.ra, this._slewTo.dec, u);
        const cur = raDecToUnit3(sl.ra, sl.dec);
        if (prev) {
          const al = 0.85 * this._slewTrailAlpha * (0.3 + 0.7 * (i / steps));
          dynLines.push(prev[0] * 1.005, prev[1] * 1.005, prev[2] * 1.005, 0.22, 0.78, 1.0, al);
          dynLines.push(cur[0] * 1.005, cur[1] * 1.005, cur[2] * 1.005, 0.22, 0.78, 1.0, al);
        }
        prev = cur;
      }
    }

    // Active Target Star blazing sprite
    let activeProj = null;
    if (this._curRa !== null && this._curDec !== null) {
      const pT = raDecToUnit3(this._curRa, this._curDec);
      const colHex = statusColor(target?.status);
      const rgb = hexToRgb01(colHex);
      dynPts.push(pT[0], pT[1], pT[2], rgb[0], rgb[1], rgb[2], 1.0, 12.5);
      activeProj = this.gl3d.project(pT[0], pT[1], pT[2]);
    }

    this.gl3d.renderFrame({
      mode: 'allsky',
      time: this._simTime,
      tessRaDeg: this._curRa ?? 0,
      tessDecDeg: this._curDec ?? 0,
      hasTarget: this._curRa !== null && this._curDec !== null,
      dynamicPoints: dynPts,
      dynamicLines: dynLines,
    });

    // ---- Crisp Projected 2D HUD Overlay (priority-sorted + collision-culled) ----
    if (activeProj) {
      const col = statusColor(target?.status);
      const lockEase = easeInOutCubic(this._slewProg);
      const b = 18 - lockEase * 10;
      const arm = 4.2;

      if (this._slewProg >= 0.99 && this._lockPing < 1) {
        ctx.strokeStyle = `rgba(34, 197, 94, ${(1 - this._lockPing).toFixed(3)})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(activeProj.x, activeProj.y, 4 + this._lockPing * 22, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.strokeStyle = this._slewProg < 0.99 ? COLORS.amber : COLORS.cyan;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(activeProj.x - b, activeProj.y - b + arm); ctx.lineTo(activeProj.x - b, activeProj.y - b); ctx.lineTo(activeProj.x - b + arm, activeProj.y - b);
      ctx.moveTo(activeProj.x + b - arm, activeProj.y - b); ctx.lineTo(activeProj.x + b, activeProj.y - b); ctx.lineTo(activeProj.x + b, activeProj.y - b + arm);
      ctx.moveTo(activeProj.x - b, activeProj.y + b - arm); ctx.lineTo(activeProj.x - b, activeProj.y + b); ctx.lineTo(activeProj.x - b + arm, activeProj.y + b);
      ctx.moveTo(activeProj.x + b - arm, activeProj.y + b); ctx.lineTo(activeProj.x + b, activeProj.y + b); ctx.lineTo(activeProj.x + b, activeProj.y + b - arm);
      ctx.stroke();

      const shortName = String(astro.starName || '').replace(/\s*\(TIC\s*\d+\)$/i, '').trim() || astro.starName;
      this._drawLabelIfFree(
        ctx, shortName, activeProj.x + b + 5, activeProj.y + 3, w, h,
        col, 'bold 7.5px "JetBrains Mono", monospace', 'left', activeProj.x - b - 5
      );
    }

    // Priority 2: Landmarks on front hemisphere
    for (const lm of ALLSKY_LANDMARKS) {
      const p3 = raDecToUnit3(lm.ra, lm.dec);
      const pr = this.gl3d.project(p3[0], p3[1], p3[2]);
      if (!pr || pr.frontDot < 0.08) continue;
      this._hitTargets.push({ x: pr.x, y: pr.y, r: 9, text: `${lm.name} · ${lm.dist} (${lm.note})` });

      if (w > 220) {
        const lCol = lm.kind === 'core' ? 'rgba(255, 198, 96, 0.92)'
          : lm.kind === 'galaxy' ? 'rgba(198, 168, 255, 0.80)'
          : 'rgba(176, 204, 236, 0.72)';
        this._drawLabelIfFree(ctx, lm.name, pr.x + 6, pr.y + 2.5, w, h, lCol, '6.8px "JetBrains Mono", monospace');
      }
    }

    // Priority 3: Constellation names on front hemisphere
    if (w > 250) {
      for (const fig of CONSTELLATION_FIGURES) {
        const p3 = raDecToUnit3(fig.labelAt[0], fig.labelAt[1]);
        const pr = this.gl3d.project(p3[0], p3[1], p3[2]);
        if (!pr || pr.frontDot < 0.22) continue;
        this._drawLabelIfFree(ctx, fig.name, pr.x, pr.y, w, h, 'rgba(130, 178, 224, 0.56)', '6.5px "JetBrains Mono", monospace', 'center');
      }
    }

    // Footer status strip
    this._drawFooterScrim(ctx, w, h);
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText('3D CELESTIAL SPHERE · MILKY WAY + TESS STRIP', 6, h - 5);
    const rightTxt = `DRAG 3D · CLICK STAR · ${this.allSkyZoom.toFixed(1)}×`;
    ctx.fillStyle = COLORS.dim;
    ctx.fillText(rightTxt, Math.max(200, w - ctx.measureText(rightTxt).width - 6), h - 5);
  }

  // ==========================================================================
  // VIEW 1B: CLASSIC 2D MOLLWEIDE ALL-SKY PROJECTION (2D/3D SWITCHER)
  // ==========================================================================
  _drawAllSky2D(ctx, w, h, snapshot, target, astro) {
    const padX = 10;
    const padY = 14;
    const cx = w * 0.5;
    const cy = h * 0.53;
    const rx = Math.max(24, (w * 0.5 - padX) * this.allSkyZoom2D);
    const ry = Math.max(20, (h * 0.41 - padY * 0.35) * this.allSkyZoom2D);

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

    if (this.allSkyZoom2D <= 1.03) {
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    this._drawFooterScrim(ctx, w, h);
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText('2D MOLLWEIDE SKY · CONSTELLATIONS + MILKY WAY', 6, h - 5);
    const rightTxt = `DRAG PAN · CLICK STAR · ${this.allSkyZoom2D.toFixed(1)}×`;
    ctx.fillStyle = COLORS.dim;
    ctx.fillText(rightTxt, Math.max(200, w - ctx.measureText(rightTxt).width - 6), h - 5);
  }

  // ==========================================================================
  // VIEW 2: TRUE 3D WEBGL2 SOLAR NEIGHBORHOOD (0–350 LY + 90 LY RADIO SPHERE)
  // ==========================================================================
  _renderLocalSolar3D(ctx, w, h, snapshot, target, astro) {
    const maxLy = this.localScaleLy;
    this.gl3d.setOrbitCamera(w, h, this.localYaw, this.localPitch, 2.48, [0, 0, 0], 1.15);

    const dynPts = [];
    const dynLines = [];

    // Helper: Galactic Cartesian (x, y_gal, z_gal) -> WebGL Y-up (X=x/max, Y=z_gal/max, Z=y_gal/max)
    const toWorld = (c) => [c.x / maxLy, c.z / maxLy, c.y / maxLy];

    // 1. EARTH / SOL blazing origin beacon
    dynPts.push(0, 0, 0, 0.32, 0.90, 1.0, 1.0, 13.5);

    // 2. Famous nearby reference stars + drop-stalks
    const landmarkProjs = [];
    for (const s of LOCAL_3D_STARS) {
      if (s.dLy > maxLy * 1.08) continue;
      const w3 = toWorld(galacticCartesian(s.l, s.b, s.dLy));
      dynPts.push(w3[0], w3[1], w3[2], 0.78, 0.90, 1.0, 0.88, 6.2);
      dynLines.push(w3[0], 0, w3[2], 0.45, 0.65, 0.88, 0.30);
      dynLines.push(w3[0], w3[1], w3[2], 0.45, 0.65, 0.88, 0.30);
      const pr = this.gl3d.project(w3[0], w3[1], w3[2]);
      if (pr) landmarkProjs.push({ s, pr });
    }

    // 3. Visited TESS hunt stars in true 3D + drop-stalks
    const visited = Array.isArray(snapshot?.visited) ? snapshot.visited : [];
    for (const v of visited) {
      const g = equatorialToGalactic(v.raDeg, v.decDeg);
      const dLy = v.distPc ? v.distPc * LY_PER_PC : null;
      if (g.l === null || dLy === null || dLy > maxLy * 1.12) continue;
      const w3 = toWorld(galacticCartesian(g.l, g.b, dLy));
      const rgb = hexToRgb01(statusColor(v.status));
      const isGood = v.status === 'PROMISING' || v.status === 'CANDIDATE' || v.status === 'CONFIRMED';
      dynPts.push(w3[0], w3[1], w3[2], rgb[0], rgb[1], rgb[2], isGood ? 1.0 : 0.72, isGood ? 7.8 : 4.8);
      dynLines.push(w3[0], 0, w3[2], rgb[0], rgb[1], rgb[2], 0.22);
      dynLines.push(w3[0], w3[1], w3[2], rgb[0], rgb[1], rgb[2], 0.22);

      const pr = this.gl3d.project(w3[0], w3[1], w3[2]);
      if (pr) {
        this._hitTargets.push({
          x: pr.x, y: pr.y, r: 8,
          ticId: v.ticId, runId: v.runId || '',
          text: `${v.label || `TIC ${v.ticId}`} · ${dLy.toFixed(1)} LY · ${v.status} [CLICK]`,
        });
      }
    }

    // 4. Active Target Star + Glowing Sightline Laser + Traveling Photon Pulse
    let activeProj = null;
    if (astro.galL !== null && astro.galB !== null) {
      const vec = this._curLocalVec;
      const actualDist = Math.hypot(vec.x, vec.y, vec.z);
      const clampedScale = actualDist > maxLy * 1.04 ? (maxLy * 1.04) / actualDist : 1;
      const wT = [
        (vec.x * clampedScale) / maxLy,
        (vec.z * clampedScale) / maxLy,
        (vec.y * clampedScale) / maxLy,
      ];
      const rgb = hexToRgb01(statusColor(target?.status));
      dynPts.push(wT[0], wT[1], wT[2], rgb[0], rgb[1], rgb[2], 1.0, 12.8);

      // Sightline beam from Sol (0,0,0) -> Target
      dynLines.push(0, 0, 0, 0.12, 0.96, 0.65, 0.85);
      dynLines.push(wT[0], wT[1], wT[2], 0.12, 0.96, 0.65, 0.85);
      // Vertical elevation stalk to Z=0 plane
      dynLines.push(wT[0], 0, wT[2], 0.12, 0.96, 0.65, 0.50);
      dynLines.push(wT[0], wT[1], wT[2], 0.12, 0.96, 0.65, 0.50);

      // Traveling photon pulse packet moving from target -> Earth
      const pulseU = 1.0 - ((this._simTime * 0.45) % 1.0);
      dynPts.push(wT[0] * pulseU, wT[1] * pulseU, wT[2] * pulseU, 0.45, 1.0, 0.85, 0.95, 7.2);

      activeProj = this.gl3d.project(wT[0], wT[1], wT[2]);
    }

    this.gl3d.renderFrame({
      mode: 'local3d',
      time: this._simTime,
      radioNormR: HUMAN_RADIO_BUBBLE_LY / maxLy,
      maxLy,
      dynamicPoints: dynPts,
      dynamicLines: dynLines,
    });

    // ---- Crisp Projected 2D HUD Overlay ----
    const pOrigin = this.gl3d.project(0, 0, 0);
    if (pOrigin) {
      this._hitTargets.push({ x: pOrigin.x, y: pOrigin.y, r: 10, text: '⊕ EARTH / SOL · 0.0 LY · Voyager 1 is 0.0026 LY away' });
      this._drawLabelIfFree(ctx, '⊕ EARTH / SOL', pOrigin.x + 9, pOrigin.y + 3, w, h, COLORS.cyan, 'bold 7.5px "JetBrains Mono", monospace');
    }

    if (activeProj) {
      const col = statusColor(target?.status);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.strokeRect(activeProj.x - 6, activeProj.y - 6, 12, 12);
      const dLabel = astro.distLy !== null ? `${astro.distLy.toFixed(1)} LY` : 'EST';
      const shortName = String(astro.starName || '').replace(/\s*\(TIC\s*\d+\)$/i, '').trim() || astro.starName;
      this._drawLabelIfFree(
        ctx, `${shortName} (${dLabel})`, activeProj.x + 9, activeProj.y - 3, w, h,
        col, 'bold 7.5px "JetBrains Mono", monospace', 'left', activeProj.x - 9
      );
    }

    // 90 LY Radio Bubble callout on rim
    if (HUMAN_RADIO_BUBBLE_LY <= maxLy * 1.15) {
      const rNorm = HUMAN_RADIO_BUBBLE_LY / maxLy;
      const pRadio = this.gl3d.project(-rNorm * 0.71, 0.02, -rNorm * 0.71);
      if (pRadio) {
        this._drawLabelIfFree(ctx, '90 LY RADIO BUBBLE', pRadio.x, pRadio.y - 3, w, h, 'rgba(255, 188, 68, 0.88)', '6.8px "JetBrains Mono", monospace', 'center');
      }
    }

    // Galactic Core bearing arrow
    const pCore = this.gl3d.project(1.06, 0, 0);
    if (pCore) {
      this._drawLabelIfFree(ctx, '→ GALACTIC CORE', clamp(pCore.x, 45, w - 55), clamp(pCore.y, 28, h - 18), w, h, COLORS.amber, '6.8px "JetBrains Mono", monospace', 'center');
    }

    // Nearby famous star labels (collision-culled)
    for (const { s, pr } of landmarkProjs) {
      this._hitTargets.push({ x: pr.x, y: pr.y, r: 8, text: `${s.name} · ${s.dLy.toFixed(1)} LY (${s.note})` });
      if (w > 220) {
        this._drawLabelIfFree(ctx, `${s.name} ${s.dLy.toFixed(0)}LY`, pr.x + 5, pr.y + 2, w, h, 'rgba(176, 206, 236, 0.72)', '6.5px "JetBrains Mono", monospace');
      }
    }

    this._drawFooterScrim(ctx, w, h);
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText(`3D SOLAR NEIGHBORHOOD · RADIUS ${Math.round(maxLy)} LY`, 6, h - 5);
    const rTxt = 'DRAG 3D · WHEEL ZOOM';
    ctx.fillStyle = COLORS.dim;
    ctx.fillText(rTxt, Math.max(195, w - ctx.measureText(rTxt).width - 6), h - 5);
  }

  // ==========================================================================
  // VIEW 3: TRUE 3D 14,000-STAR TILTED BARRED SPIRAL MILKY WAY
  // ==========================================================================
  _renderMilkyWay3D(ctx, w, h, target, astro) {
    const z = clamp(this.galaxyZoom, 0.72, 4.2);
    const zoomFrac = clamp((z - 1.0) / 2.6, 0, 1);
    const solPos = [0, 0, 0.533];
    const lookAt = [0, 0, solPos[2] * zoomFrac];
    const dist = 2.88 / z;

    this.gl3d.setOrbitCamera(w, h, this.galaxyYaw, this.galaxyPitch, dist, lookAt, 1.16);

    const dynPts = [];
    const dynLines = [];

    // Sol blazing cyan-white beacon + active target bearing vector in 3D galactic plane
    dynPts.push(solPos[0], solPos[1], solPos[2], 0.25, 0.96, 1.0, 1.0, 11.5);
    const lRad = this._curGalL * DEG2RAD;
    const vx = Math.sin(lRad);
    const vz = -Math.cos(lRad);
    const vecLen = 0.16 / Math.pow(z, 0.35);
    const tx = solPos[0] + vx * vecLen;
    const tz = solPos[2] + vz * vecLen;
    const rgb = hexToRgb01(statusColor(target?.status));
    dynLines.push(solPos[0], 0.005, solPos[2], 0.22, 0.85, 1.0, 0.9);
    dynLines.push(tx, 0.005, tz, 0.22, 0.85, 1.0, 0.9);
    dynPts.push(tx, 0.005, tz, rgb[0], rgb[1], rgb[2], 1.0, 8.5);

    this.gl3d.renderFrame({
      mode: 'galaxy',
      time: this._simTime,
      galaxyZoom: z,
      solGalPos: solPos,
      dynamicPoints: dynPts,
      dynamicLines: dynLines,
    });

    // ---- Projected 2D HUD Labels (priority-sorted + collision-culled) ----
    const pSol = this.gl3d.project(solPos[0], solPos[1], solPos[2]);
    if (pSol) {
      this._hitTargets.push({ x: pSol.x, y: pSol.y, r: 12, text: '⊕ EARTH / SOL · 26,670 LY from Core · TESS Bubble = ~300 LY (0.3%)' });
      this._drawLabelIfFree(ctx, '⊕ EARTH / TESS (~300 LY)', pSol.x + 10, pSol.y + 3, w, h, COLORS.green, 'bold 7.5px "JetBrains Mono", monospace', 'left', pSol.x - 10);
    }

    const pCore = this.gl3d.project(0, 0, 0);
    if (pCore) {
      this._hitTargets.push({ x: pCore.x, y: pCore.y, r: 10, text: 'SGR A* · Supermassive Black Hole (26,670 LY from Earth)' });
      this._drawLabelIfFree(ctx, 'SGR A* CORE', pCore.x + 8, pCore.y + 3, w, h, 'rgba(255, 204, 114, 0.94)', 'bold 7.2px "JetBrains Mono", monospace', 'left', pCore.x - 8);
    }

    // 3D Satellite dwarf galaxies (LMC & SMC)
    if (z < 1.8) {
      for (const sat of [
        { name: 'LMC 163k LY', pos: [-0.76, -0.18, 0.54] },
        { name: 'SMC 200k LY', pos: [-0.66, -0.24, 0.72] },
      ]) {
        const pr = this.gl3d.project(sat.pos[0], sat.pos[1], sat.pos[2]);
        if (!pr) continue;
        this._hitTargets.push({ x: pr.x, y: pr.y, r: 9, text: `${sat.name} · Satellite dwarf galaxy orbiting Milky Way` });
        this._drawLabelIfFree(ctx, sat.name, pr.x + 7, pr.y + 2, w, h, 'rgba(202, 174, 255, 0.80)', '6.5px "JetBrains Mono", monospace', 'left', pr.x - 7);
      }
    }

    // Major spiral arm callouts
    if (w > 240) {
      for (const arm of [
        { label: 'PERSEUS ARM', pos: [0.46, 0, 0.62] },
        { label: 'SCUTUM-CENTAURUS', pos: [-0.58, 0, -0.35] },
        { label: 'SAGITTARIUS ARM', pos: [0.38, 0, -0.46] },
        { label: 'ORION SPUR', pos: [-0.28, 0, 0.56] },
      ]) {
        const pr = this.gl3d.project(arm.pos[0], arm.pos[1], arm.pos[2]);
        if (!pr) continue;
        this._drawLabelIfFree(ctx, arm.label, pr.x, pr.y, w, h, 'rgba(148, 182, 224, 0.64)', '6.5px "JetBrains Mono", monospace', 'center');
      }
    }

    this._drawFooterScrim(ctx, w, h);
    const dStr = astro.distLy !== null ? `${astro.distLy.toFixed(0)} LY` : '~70 LY';
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText(`3D MILKY WAY (100k LY) · STAR ${dStr} · DRAG TO TILT`, 6, h - 5);
  }

  // ==========================================================================
  // VIEW 4: COSMOS — LOGARITHMIC POWERS-OF-10 UNIVERSE LADDER (EARTH -> 93B LY)
  // ==========================================================================
  _drawCosmosLadder(ctx, w, h, target, astro) {
    const cx = w * 0.5;
    const cy = h * 0.53;
    const maxR = Math.max(40, Math.min(w * 0.44, h * 0.40));
    const minLog = -3.0;
    const maxLog = 11.0;
    const logToR = (logVal) => clamp((logVal - minLog) / (maxLog - minLog), 0.04, 1.0) * maxR;

    // Glowing emerald TESS Exoplanet Hunt Band (10 LY .. 350 LY)
    const rTessIn = logToR(Math.log10(10));
    const rTessOut = logToR(Math.log10(350));
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.22)';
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
      ctx.strokeStyle = tk.exp === 2 ? 'rgba(34, 197, 94, 0.45)' : tk.exp === 11 ? 'rgba(255, 107, 157, 0.55)' : 'rgba(38, 60, 92, 0.72)';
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
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
      this._hitTargets.push({ x, y, r: 9, text: `${m.name} (${formatLyCompact(m.distLy)}) · ${m.note}` });

      if (w > 240) {
        const alignRight = Math.cos(m.ang) < -0.2;
        this._drawLabelIfFree(ctx, m.name, x + (alignRight ? -5 : 5), y + 2.5, w, h, m.color, '6.8px "JetBrains Mono", monospace', alignRight ? 'right' : 'left');
      }
    }

    // Center EARTH / HUMANITY origin
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.fill();
    this._hitTargets.push({ x: cx, y: cy, r: 8, text: '⊕ EARTH · Center of our observable horizon (0 LY)' });

    // Live glowing pin for the currently scanned TESS star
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
    ctx.beginPath();
    ctx.arc(sx, sy, 2.8, 0, Math.PI * 2);
    ctx.fill();

    const dText = astro.distLy !== null ? `${astro.distLy.toFixed(1)} LY` : '~70 LY';
    this._drawLabelIfFree(ctx, `★ ${astro.starName} (${dText})`, sx + 8, sy - 4, w, h, COLORS.green, 'bold 7.5px "JetBrains Mono", monospace');

    this._drawFooterScrim(ctx, w, h);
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
    ctx.arc(best.x, best.y, 7, 0, Math.PI * 2);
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
