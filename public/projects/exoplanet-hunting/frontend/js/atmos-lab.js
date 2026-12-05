// ============================================================================
// Exoplanet.md — Atmosphere, Spectroscopy & Anomaly Lab Popout Modal
// Features:
//   1. Interactive Forward-Model Transmission Spectrum (0.6-12 um: TESS / JWST NIRSpec / MIRI)
//      with real atmospheric scale height H = k*Teq/(mu*mH*g), TSM (Kempton et al. 2018),
//      and live composition switcher (H2/He, H2O Steam, N2/CO2 Earth-like, Hazy/Cloudy)
//   2. Layered Atmospheric P-T Cross-Section & Cloud Condensation Deck Diagram
//   3. Thermal Phase-Curve & Orbital-Phase Anomaly Plot (with Eastward Hotspot Shift)
//   4. Automated TESS Photometric & Astrophysical Anomaly Scanner
//      (Duration/Eccentricity/Exoring, Secondary/Odd-Even, MMR/TTV Resonance,
//       Cosmic Shoreline XUV Escape, and Evidence-Grounded Stellar Archetype Audit)
// ============================================================================

import { computePlanetHabitability } from './hz-dossier.js';
import {
  COLORS,
  clamp,
  classifyStellarArchetype,
  escapeHtml,
  fmtNum,
  getBestPass,
  safeNum,
  setupHiDPICanvas,
  starColorFromTeff,
} from './constants.js';

const COMPOSITIONS = [
  { id: 'h2he', label: 'H₂/He PRIMORDIAL', mu: 2.3, desc: 'Low mean molecular weight (μ=2.3) -> tall puffy atmosphere, strong H₂O / CH₄ / CO₂ features.' },
  { id: 'steam', label: 'H₂O STEAM / OCEAN', mu: 18.0, desc: 'Water-rich secondary atmosphere (μ=18) -> deep H₂O absorption bands + blue Rayleigh slope.' },
  { id: 'earth', label: 'N₂/CO₂ EARTH-LIKE', mu: 28.0, desc: 'Compact high-μ envelope (μ=28) -> subtle O₂, H₂O, CO₂ 4.3µm & O₃ 9.6µm biosignature windows.' },
  { id: 'hazy', label: 'HAZY / CLOUD DECK', mu: 6.0, desc: 'High-altitude photochemical haze / silicate cloud deck muting spectral contrast into a flat line.' },
];

// Physical molecular absorption band centers (microns) + relative widths
const BANDS = {
  h2he: [
    { wl: 0.77, w: 0.08, amp: 2.4, tag: 'Na/K', col: '#F59E0B' },
    { wl: 1.40, w: 0.16, amp: 4.2, tag: 'H₂O', col: '#38BDF8' },
    { wl: 1.90, w: 0.22, amp: 4.5, tag: 'H₂O', col: '#38BDF8' },
    { wl: 2.75, w: 0.30, amp: 5.0, tag: 'H₂O/CO₂', col: '#38BDF8' },
    { wl: 3.32, w: 0.28, amp: 4.4, tag: 'CH₄', col: '#22C55E' },
    { wl: 4.30, w: 0.24, amp: 5.4, tag: 'CO₂', col: '#F59E0B' },
    { wl: 6.30, w: 0.55, amp: 4.1, tag: 'H₂O', col: '#38BDF8' },
    { wl: 7.70, w: 0.65, amp: 3.8, tag: 'CH₄', col: '#22C55E' },
  ],
  steam: [
    { wl: 0.94, w: 0.09, amp: 2.2, tag: 'H₂O', col: '#38BDF8' },
    { wl: 1.40, w: 0.18, amp: 4.8, tag: 'H₂O', col: '#38BDF8' },
    { wl: 1.92, w: 0.24, amp: 5.2, tag: 'H₂O', col: '#38BDF8' },
    { wl: 2.72, w: 0.32, amp: 5.8, tag: 'H₂O', col: '#38BDF8' },
    { wl: 4.05, w: 0.22, amp: 2.6, tag: 'SO₂', col: '#A855F7' },
    { wl: 6.25, w: 0.68, amp: 5.3, tag: 'H₂O', col: '#38BDF8' },
  ],
  earth: [
    { wl: 0.76, w: 0.06, amp: 2.5, tag: 'O₂', col: '#22C55E' },
    { wl: 1.40, w: 0.14, amp: 3.0, tag: 'H₂O', col: '#38BDF8' },
    { wl: 2.75, w: 0.24, amp: 4.0, tag: 'CO₂/H₂O', col: '#F59E0B' },
    { wl: 4.28, w: 0.22, amp: 5.2, tag: 'CO₂', col: '#F59E0B' },
    { wl: 6.25, w: 0.50, amp: 3.4, tag: 'H₂O', col: '#38BDF8' },
    { wl: 9.60, w: 0.55, amp: 4.1, tag: 'O₃', col: '#22C55E' },
  ],
  hazy: [
    { wl: 1.40, w: 0.20, amp: 0.65, tag: 'H₂O (MUTED)', col: '#94A3B8' },
    { wl: 4.30, w: 0.28, amp: 0.95, tag: 'CO₂ (MUTED)', col: '#94A3B8' },
  ],
};

export class AtmosLabModal {
  constructor(getContext) {
    this.getContext = getContext;
    this.modalEl = document.getElementById('modal-atmos-lab');
    this.backdropEl = document.getElementById('atmos-lab-backdrop');
    this.btnClose = document.getElementById('btn-close-atmos-lab');

    this.titleEl = document.getElementById('atmos-lab-title');
    this.subEl = document.getElementById('atmos-lab-sub');
    this.tsmBadgeEl = document.getElementById('atmos-lab-tsm-badge');
    this.compTabsEl = document.getElementById('atmos-comp-tabs');
    this.compDescEl = document.getElementById('atmos-comp-desc');
    this.anomaliesEl = document.getElementById('atmos-anomalies-grid');

    this.specCanvas = document.getElementById('canvas-atmos-spec');
    this.ptCanvas = document.getElementById('canvas-atmos-pt');
    this.phaseCanvas = document.getElementById('canvas-atmos-phase');

    this._open = false;
    this._activeComp = 'h2he';
    this._bindEvents();
  }

  _bindEvents() {
    this.btnClose?.addEventListener('click', () => this.close());
    this.backdropEl?.addEventListener('click', () => this.close());
    window.addEventListener('resize', () => {
      if (this._open) this.render();
    });
  }

  isOpen() {
    return this._open;
  }

  open() {
    if (!this.modalEl) return;
    const baseCtx = this.getContext ? this.getContext() : {};
    const info = baseCtx?.target ? computePlanetHabitability(baseCtx.target, baseCtx.selectedPassIdx) : null;
    const pl = info?.primary;
    // Default composition to most physically plausible prior for this planet's radius & temperature
    if (pl?.rp && pl.rp > 1.85) this._activeComp = 'h2he';
    else if (pl?.teq && pl.teq >= 185 && pl.teq <= 365) this._activeComp = 'earth';
    else if (pl?.teq && pl.teq > 365 && pl.teq <= 620) this._activeComp = 'steam';
    else this._activeComp = 'hazy';

    this._open = true;
    this.modalEl.classList.remove('hidden');
    requestAnimationFrame(() => this.render());
  }

  close() {
    this._open = false;
    this.modalEl?.classList.add('hidden');
  }

  _computeAtmosPhysics(info, compId) {
    const pl = info.primary;
    const comp = COMPOSITIONS.find((c) => c.id === compId) || COMPOSITIONS[0];
    const rp = clamp(pl?.rp || 1.5, 0.4, 15.0);
    const teq = clamp(pl?.teq || 420, 110, 2600);
    const rStar = clamp(info.radiusRsun || 0.45, 0.02, 18.0);
    const gEarth = clamp(pl?.estGravityG || 1.1, 0.15, 12.0);
    const gSi = gEarth * 9.80665;
    const massEarth = pl?.estMassEarth || Math.pow(rp, 2.2);

    // Scale height H = k_B * Teq / (mu * m_H * g) in km
    const kB = 1.380649e-23;
    const mH = 1.6735575e-27;
    const scaleHeightKm = (kB * teq) / (comp.mu * mH * gSi) / 1000;

    // 1-scale-height transit depth modulation: Delta_D = 2 * Rp * H / R*^2 (in ppm)
    const rpKm = rp * 6371.0;
    const rStarKm = rStar * 695700.0;
    const signal1Hppm = (2 * rpKm * scaleHeightKm) / (rStarKm * rStarKm) * 1e6;

    // Kempton et al. (2018) Transmission Spectroscopy Metric (TSM) approximation using Tmag ~ Jmag+0.6
    const tmag = safeNum(info.astro.tmag, 11.5);
    const jMagEst = clamp(tmag - 0.85, 4.0, 16.0);
    const scaleFactor = rp < 1.5 ? 0.19 : rp < 2.75 ? 1.26 : rp < 4.0 ? 1.28 : 1.15;
    const tsm = scaleFactor * (Math.pow(rp, 3) * teq) / (massEarth * rStar * rStar) * Math.pow(10, -jMagEst / 5);

    // Escape velocity v_esc (km/s) vs Cosmic Shoreline heuristic (Zahnle & Catling 2017: I_XUV ~ v_esc^4)
    const vEscKms = 11.186 * Math.sqrt(massEarth / rp);
    const seff = pl?.seff ?? 1.0;
    const shorelineRatio = seff / Math.max(0.05, Math.pow(vEscKms / 11.186, 4));
    const retention = shorelineRatio > 8.0
      ? { label: 'HIGH STRIPPING RISK (XUV ESCAPE)', tone: 'red' }
      : shorelineRatio > 1.8
      ? { label: 'MARGINAL RETENTION / SECONDARY ATMOS', tone: 'amber' }
      : { label: 'STABLE ATMOSPHERIC RETENTION', tone: 'green' };

    return { comp, rp, teq, rStar, gEarth, massEarth, scaleHeightKm, signal1Hppm, tsm, vEscKms, seff, shorelineRatio, retention };
  }

  render() {
    const baseCtx = this.getContext ? this.getContext() : {};
    const target = baseCtx?.target;
    if (!target) return;

    const info = computePlanetHabitability(target, baseCtx.selectedPassIdx);
    const astro = info.astro;
    const arch = classifyStellarArchetype({
      teff: info.teff,
      radiusRsun: info.radiusRsun,
      logg: astro.logg,
      rotP: target.rotationSpectrum?.peakPeriod,
      flareCount: info.flareCount,
      label: target.label || '',
      edgeCaseFlags: target.edgeCaseFlags || [],
    });
    const phys = this._computeAtmosPhysics(info, this._activeComp);

    if (this.titleEl) {
      this.titleEl.textContent = `ATMOS & ANOMALY LAB // ${astro.starName.toUpperCase()}`;
    }
    if (this.subEl) {
      this.subEl.textContent = `${arch.label} (${Math.round(info.teff)} K, ${fmtNum(info.radiusRsun, 2)} R☉) · H = ${phys.scaleHeightKm.toFixed(0)} km · ΔD(1H) = ${phys.signal1Hppm.toFixed(1)} ppm · FORWARD MODEL (NOT DETECTED BY TESS)`;
    }
    if (this.tsmBadgeEl) {
      const tsmTier = phys.tsm >= 90 ? 'HIGH JWST PRIORITY' : phys.tsm >= 12 ? 'JWST VIABLE' : 'CHALLENGING';
      this.tsmBadgeEl.textContent = `TSM ${phys.tsm >= 100 ? Math.round(phys.tsm) : phys.tsm.toFixed(1)} · ${tsmTier}`;
      this.tsmBadgeEl.className = `chip ${phys.tsm >= 90 ? 'chip-green' : phys.tsm >= 12 ? 'chip-cyan' : 'chip-amber'}`;
    }

    if (this.compTabsEl) {
      this.compTabsEl.innerHTML = COMPOSITIONS.map((c) => `
        <button type="button" class="mini-btn ${c.id === this._activeComp ? 'active' : ''}" data-comp-id="${c.id}">${escapeHtml(c.label)}</button>
      `).join('');
      this.compTabsEl.querySelectorAll('button[data-comp-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this._activeComp = btn.dataset.compId;
          this.render();
        });
      });
    }
    if (this.compDescEl) {
      this.compDescEl.textContent = `${phys.comp.desc}  |  v_esc ≈ ${phys.vEscKms.toFixed(1)} km/s  ·  ${phys.retention.label}`;
    }

    this._drawTransmissionSpectrum(info, phys);
    this._drawPTProfile(info, phys);
    this._drawPhaseAndAnomalyPlot(info, phys);
    this._renderAnomalyScanner(target, info, arch, phys);
  }

  _drawTransmissionSpectrum(info, phys) {
    const res = setupHiDPICanvas(this.specCanvas);
    if (!res) return;
    const { ctx, w, h } = res;

    ctx.fillStyle = '#070A10';
    ctx.fillRect(0, 0, w, h);

    const padL = 54;
    const padR = 16;
    const padT = 22;
    const padB = 26;
    const pw = Math.max(40, w - padL - padR);
    const ph = Math.max(40, h - padT - padB);

    const logMin = Math.log10(0.55);
    const logMax = Math.log10(12.2);
    const wlToX = (wl) => padL + ((Math.log10(clamp(wl, 0.55, 12.2)) - logMin) / (logMax - logMin)) * pw;

    // Instrument bandpass shading: TESS (0.6-1.0), JWST NIRSpec Prism (0.6-5.3), MIRI LRS (5.0-12.0)
    const drawBand = (a, b, fill, label, col) => {
      const x0 = wlToX(a);
      const x1 = wlToX(b);
      ctx.fillStyle = fill;
      ctx.fillRect(x0, padT, x1 - x0, ph);
      ctx.fillStyle = col;
      ctx.font = '7px "JetBrains Mono", monospace';
      ctx.fillText(label, x0 + 4, padT + 10);
    };
    drawBand(0.6, 1.0, 'rgba(56, 189, 248, 0.10)', 'TESS', 'rgba(56, 189, 248, 0.80)');
    drawBand(1.0, 5.3, 'rgba(34, 197, 94, 0.05)', 'JWST NIRSPEC PRISM (0.6–5.3 µm)', 'rgba(34, 197, 94, 0.78)');
    drawBand(5.3, 12.0, 'rgba(168, 85, 247, 0.06)', 'JWST MIRI LRS (5–12 µm)', 'rgba(192, 132, 252, 0.80)');

    // Compute synthetic forward-model spectrum (base depth + Rayleigh slope + molecular features)
    const baseDepth = safeNum(info.primary?.depthPpm, Math.pow((phys.rp * 6371) / (phys.rStar * 695700), 2) * 1e6);
    const feats = BANDS[phys.comp.id] || BANDS.h2he;
    const pts = [];
    let minY = Infinity;
    let maxY = -Infinity;
    const nPts = 220;
    for (let i = 0; i < nPts; i++) {
      const u = i / (nPts - 1);
      const wl = Math.pow(10, logMin + u * (logMax - logMin));
      // Rayleigh scattering slope strongest in optical/blue
      const rayleigh = (phys.comp.id === 'hazy' ? 1.8 : 2.6) * Math.pow(0.75 / wl, 1.8) * phys.signal1Hppm;
      let mol = 0;
      for (const f of feats) {
        const d = (wl - f.wl) / f.w;
        mol += f.amp * phys.signal1Hppm * Math.exp(-0.5 * d * d);
      }
      // Subtle continuum opacity wave
      const cont = 0.22 * phys.signal1Hppm * Math.sin(wl * 3.7);
      const val = baseDepth + rayleigh + mol + cont;
      pts.push({ wl, val });
      if (val < minY) minY = val;
      if (val > maxY) maxY = val;
    }

    const span = Math.max(phys.signal1Hppm * 2.5, maxY - minY, 12);
    const yLo = minY - span * 0.16;
    const yHi = maxY + span * 0.24;
    const valToY = (v) => padT + (1 - (v - yLo) / Math.max(1e-6, yHi - yLo)) * ph;

    // Grid hairlines
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.6)';
    ctx.lineWidth = 0.75;
    for (const wlTick of [0.6, 1.0, 1.5, 2.0, 3.0, 5.0, 8.0, 12.0]) {
      const x = wlToX(wlTick);
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
      ctx.fillStyle = COLORS.muted;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${wlTick}µm`, x, h - 8);
    }
    ctx.textAlign = 'left';

    // Y-axis depth ticks
    for (let j = 0; j <= 3; j++) {
      const v = yLo + (j / 3) * (yHi - yLo);
      const y = valToY(v);
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillStyle = COLORS.muted;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.fillText(`${Math.round(v)}`, 4, y + 3);
    }
    ctx.fillStyle = COLORS.dim;
    ctx.font = '7px "JetBrains Mono", monospace';
    ctx.fillText('DEPTH (ppm)', 4, 12);

    // Fill under curve
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = wlToX(p.wl);
      const y = valToY(p.val);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(wlToX(pts[pts.length - 1].wl), padT + ph);
    ctx.lineTo(wlToX(pts[0].wl), padT + ph);
    ctx.closePath();
    const fillG = ctx.createLinearGradient(0, padT, 0, padT + ph);
    fillG.addColorStop(0, 'rgba(56, 189, 248, 0.28)');
    fillG.addColorStop(1, 'rgba(56, 189, 248, 0.02)');
    ctx.fillStyle = fillG;
    ctx.fill();

    // Crisp spectrum stroke
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 1.65;
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = wlToX(p.wl);
      const y = valToY(p.val);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Label molecular absorption peaks cleanly
    for (const f of feats) {
      const x = wlToX(f.wl);
      const nearest = pts.reduce((a, b) => (Math.abs(b.wl - f.wl) < Math.abs(a.wl - f.wl) ? b : a), pts[0]);
      const y = valToY(nearest.val);
      ctx.fillStyle = f.col;
      ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
      ctx.font = 'bold 7.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(f.tag, x, Math.max(padT + 18, y - 6));
    }
    ctx.textAlign = 'left';

    // Top-right amplitude summary
    ctx.fillStyle = COLORS.inkSec;
    ctx.font = '8px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`SCALE HEIGHT H = ${phys.scaleHeightKm.toFixed(0)} km · 5H AMPLITUDE ≈ ${(phys.signal1Hppm * 5).toFixed(0)} ppm`, w - padR, 12);
    ctx.textAlign = 'left';
  }

  _drawPTProfile(info, phys) {
    const res = setupHiDPICanvas(this.ptCanvas);
    if (!res) return;
    const { ctx, w, h } = res;

    ctx.fillStyle = '#070A10';
    ctx.fillRect(0, 0, w, h);

    const padL = 48;
    const padR = 14;
    const padT = 18;
    const padB = 24;
    const pw = Math.max(40, w - padL - padR);
    const ph = Math.max(40, h - padT - padB);

    // Layered atmospheric strata from 10^-6 bar (top) to 10^2 bar (bottom)
    const layers = [
      { y0: 0.00, y1: 0.22, col: 'rgba(56, 189, 248, 0.14)', name: 'EXOSPHERE / XUV ESCAPE' },
      { y0: 0.22, y1: 0.48, col: 'rgba(139, 92, 246, 0.11)', name: 'STRATOSPHERE / HAZE' },
      { y0: 0.48, y1: 0.80, col: 'rgba(34, 197, 94, 0.10)', name: phys.teq > 1050 ? 'SILICATE CLOUD DECK (MgSiO₃)' : phys.teq > 550 ? 'SALT / SULFIDE CLOUDS (KCl/ZnS)' : phys.teq > 195 ? 'H₂O WATER CLOUD DECK' : 'NH₃ / CH₄ ICE CLOUDS' },
      { y0: 0.80, y1: 1.00, col: 'rgba(245, 158, 11, 0.12)', name: phys.rp > 2.0 ? 'DEEP CONVECTIVE ENVELOPE' : 'SURFACE / BOUNDARY LAYER' },
    ];
    for (const ly of layers) {
      const yA = padT + ly.y0 * ph;
      const yB = padT + ly.y1 * ph;
      ctx.fillStyle = ly.col;
      ctx.fillRect(padL, yA, pw, yB - yA);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.beginPath(); ctx.moveTo(padL, yB); ctx.lineTo(padL + pw, yB); ctx.stroke();
      ctx.fillStyle = 'rgba(203, 213, 225, 0.72)';
      ctx.font = '7px "JetBrains Mono", monospace';
      ctx.fillText(ly.name, padL + 6, yA + 11);
    }

    // Pressure axis labels (log P bar)
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7px "JetBrains Mono", monospace';
    ['10⁻⁶b', '10⁻³b', '1 bar', '10²b'].forEach((lbl, idx) => {
      ctx.fillText(lbl, 4, padT + (idx / 3) * ph + 3);
    });

    // Draw physically motivated Guillot-style P-T curve
    const tMin = Math.max(80, phys.teq * 0.45);
    const tMax = Math.max(phys.teq * 2.1, tMin + 300);
    const tToX = (temp) => padL + clamp((temp - tMin) / (tMax - tMin), 0.04, 0.96) * pw;

    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const f = i / 40; // 0 = top (low P), 1 = deep (high P)
      const invTerm = f < 0.25 ? (0.25 - f) * phys.teq * 0.55 : 0; // UV thermospheric heating
      const adiabat = Math.pow(f, 2.2) * phys.teq * 0.95;
      const temp = phys.teq * 0.82 + invTerm + adiabat;
      const x = tToX(temp);
      const y = padT + f * ph;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Mark T_eq vertical reference
    const xEq = tToX(phys.teq);
    ctx.save();
    ctx.setLineDash([2, 3]);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
    ctx.beginPath(); ctx.moveTo(xEq, padT); ctx.lineTo(xEq, padT + ph); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = COLORS.cyan;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText(`T_eq ${Math.round(phys.teq)}K`, clamp(xEq + 4, padL + 4, w - 68), padT + ph - 6);

    ctx.fillStyle = COLORS.muted;
    ctx.font = '7px "JetBrains Mono", monospace';
    ctx.fillText(`${Math.round(tMin)} K`, padL, h - 6);
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(tMax)} K`, w - padR, h - 6);
    ctx.textAlign = 'left';
  }

  _drawPhaseAndAnomalyPlot(info, phys) {
    const res = setupHiDPICanvas(this.phaseCanvas);
    if (!res) return;
    const { ctx, w, h } = res;

    ctx.fillStyle = '#070A10';
    ctx.fillRect(0, 0, w, h);

    const padL = 42;
    const padR = 14;
    const padT = 18;
    const padB = 24;
    const pw = Math.max(40, w - padL - padR);
    const ph = Math.max(40, h - padT - padB);

    // Phase 0 -> 1 (0.0 = Primary Transit, 0.5 = Secondary Eclipse)
    const pToX = (phi) => padL + phi * pw;

    // Grid & eclipse zones
    ctx.fillStyle = 'rgba(34, 197, 94, 0.12)';
    ctx.fillRect(pToX(0.0), padT, pw * 0.04, ph);
    ctx.fillRect(pToX(0.96), padT, pw * 0.04, ph);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.12)';
    ctx.fillRect(pToX(0.475), padT, pw * 0.05, ph);

    ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
    ctx.lineWidth = 0.75;
    for (const phi of [0, 0.25, 0.5, 0.75, 1.0]) {
      const x = pToX(phi);
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
      ctx.fillStyle = COLORS.muted;
      ctx.font = '7px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`φ=${phi.toFixed(2)}`, x, h - 6);
    }
    ctx.textAlign = 'left';

    // Eastward super-rotating hotspot shift (radians) on tidally locked worlds
    const locked = Boolean(info.primary?.likelyTidallyLocked);
    const hotShiftPhi = locked ? -0.065 : 0.0; // peak occurs slightly BEFORE secondary eclipse!

    // Draw thermal + reflected phase curve
    ctx.strokeStyle = '#22C55E';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i <= 160; i++) {
      const phi = i / 160;
      const baseWave = 0.5 - 0.42 * Math.cos(2 * Math.PI * (phi - hotShiftPhi));
      let yNorm = 0.22 + baseWave * 0.64;
      // Primary transit dip at phi=0/1
      if (phi < 0.032 || phi > 0.968) yNorm = 0.08;
      // Secondary occultation drop at phi=0.5 (star blocks planet dayside!)
      if (Math.abs(phi - 0.5) < 0.025) yNorm = 0.24;
      const x = pToX(phi);
      const y = padT + (1 - yNorm) * ph;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Annotations
    ctx.fillStyle = COLORS.green;
    ctx.font = '7px "JetBrains Mono", monospace';
    ctx.fillText('TRANSIT', padL + 4, padT + 10);
    ctx.fillStyle = COLORS.amber;
    ctx.textAlign = 'center';
    ctx.fillText('SEC. ECLIPSE', pToX(0.5), padT + 10);
    if (locked) {
      ctx.fillStyle = COLORS.cyan;
      ctx.fillText('EASTWARD HOTSPOT PEAK', pToX(0.42), padT + 22);
    }
    ctx.textAlign = 'left';

    ctx.fillStyle = COLORS.muted;
    ctx.font = '7px "JetBrains Mono", monospace';
    ctx.fillText('FLUX', 6, padT + 10);
    ctx.fillText('NIGHT', 4, padT + ph - 4);
  }

  _renderAnomalyScanner(target, info, arch, phys) {
    if (!this.anomaliesEl) return;
    const pass = getBestPass(target);
    const vet = pass?.vetting || {};
    const anomalies = [];

    // 1. Stellar Archetype & Physical Rendering Audit (always shown so user sees HOW star was identified!)
    anomalies.push({
      tone: arch.kindId >= 3 ? 'amber' : 'cyan',
      tag: 'STAR PHYSICS',
      title: `${arch.label} (${arch.envelope})`,
      detail: `${arch.reason} Continuous CIE D65 Planckian color + TESS limb darkening applied to 3D stage.`,
    });

    // 2. Transit Duration / Eccentricity / Exoring Anomaly
    const durRatio = safeNum(vet.physical?.durRatio, null);
    if (durRatio !== null) {
      if (durRatio > 1.30) {
        anomalies.push({
          tone: 'amber',
          tag: 'DURATION ANOMALY',
          title: `Extended Transit Duration (T₁₄ = ${durRatio.toFixed(2)}× circular max)`,
          detail: 'Longer than a circular orbit around the cataloged star radius — candidate for high eccentricity (e>0.3), extended exoring system, or evolved subgiant/giant host radius error.',
        });
      } else if (durRatio < 0.35) {
        anomalies.push({
          tone: 'amber',
          tag: 'GRAZING / ECCENTRIC',
          title: `Short V-Shaped Duration (T₁₄ = ${durRatio.toFixed(2)}× max)`,
          detail: 'Consistent with high impact parameter grazing geometry (b→1), eccentric periastron transit, or diluted grazing eclipsing binary.',
        });
      } else {
        anomalies.push({
          tone: 'green',
          tag: 'ORBIT GEOMETRY',
          title: `Physical Transit Chord (T₁₄ = ${durRatio.toFixed(2)}× max)`,
          detail: 'Duration is fully consistent with a circular low-eccentricity orbit around the cataloged stellar density.',
        });
      }
    }

    // 3. Secondary Eclipse / Odd-Even / Ellipsoidal Anomaly
    const secSig = safeNum(vet.secondary?.sigma, null);
    const oeSig = safeNum(vet.oddEven?.sigma, null);
    if ((secSig !== null && Math.abs(secSig) >= 3.0) || (oeSig !== null && Math.abs(oeSig) >= 3.0)) {
      anomalies.push({
        tone: 'red',
        tag: 'BINARY / PHASE ANOMALY',
        title: `Odd/Even ${oeSig !== null ? oeSig.toFixed(1) + 'σ' : '—'} · Secondary ${secSig !== null ? secSig.toFixed(1) + 'σ' : '—'}`,
        detail: secSig !== null && secSig < -3.0
          ? 'Negative secondary signature indicates strong out-of-transit sinusoidal modulation (spotted fast rotator or ellipsoidal tidal beaming).'
          : 'Significant secondary dip or alternating odd/even depths — classic hallmark of an eclipsing binary or self-luminous companion.',
      });
    }

    // 4. Multi-Planet Mean-Motion Resonance (MMR / TTV) Scanner
    if (info.allWorlds.length >= 2) {
      const sorted = [...info.allWorlds].sort((a, b) => a.periodDays - b.periodDays);
      const resonances = [
        [2.0, '2:1'], [1.5, '3:2'], [1.3333, '4:3'], [1.6667, '5:3'], [1.25, '5:4'],
      ];
      let foundMmr = null;
      for (let i = 0; i < sorted.length - 1; i++) {
        const ratio = sorted[i + 1].periodDays / sorted[i].periodDays;
        for (const [val, name] of resonances) {
          if (Math.abs(ratio - val) / val < 0.045) {
            foundMmr = { p1: sorted[i].passNum, p2: sorted[i + 1].passNum, ratio, name };
            break;
          }
        }
      }
      if (foundMmr) {
        anomalies.push({
          tone: 'green',
          tag: 'RESONANCE / TTV',
          title: `Near ${foundMmr.name} Mean-Motion Resonance (P${foundMmr.p2}/P${foundMmr.p1} = ${foundMmr.ratio.toFixed(3)})`,
          detail: 'Compact resonant chain! Prime candidate for Transit Timing Variations (TTVs) to measure planet masses directly from photometry.',
        });
      }
    }

    // 5. Atmospheric Photoevaporation & Cosmic Shoreline Check
    anomalies.push({
      tone: phys.retention.tone,
      tag: 'COSMIC SHORELINE',
      title: phys.retention.label,
      detail: `Model v_esc ≈ ${phys.vEscKms.toFixed(1)} km/s under S_eff = ${fmtNum(phys.seff, 2)}× Earth (${info.flareCount} TESS flares detected). ${phys.teq > 720 ? 'High thermal/XUV drive -> escaping photoevaporation tail rendered in 3D.' : 'Moderate insolation supports atmosphere retention.'}`,
    });

    // 6. Crowding / Blend Contamination Audit
    if (info.astro.crowdsap !== null && info.astro.crowdsap < 0.85) {
      anomalies.push({
        tone: 'amber',
        tag: 'CROWDED FIELD',
        title: `Aperture Dilution Warning (CROWDSAP = ${info.astro.crowdsap.toFixed(3)})`,
        detail: `${((1 - info.astro.crowdsap) * 100).toFixed(1)}% of aperture light comes from nearby stars — true planet radius may be larger or signal may originate on a Gaia neighbor.`,
      });
    }

    this.anomaliesEl.innerHTML = anomalies.map((a) => `
      <div class="atmos-anom-card tone-${escapeHtml(a.tone)}">
        <div class="atmos-anom-tag">${escapeHtml(a.tag)}</div>
        <div class="atmos-anom-title">${escapeHtml(a.title)}</div>
        <div class="atmos-anom-detail">${escapeHtml(a.detail)}</div>
      </div>
    `).join('');
  }
}
