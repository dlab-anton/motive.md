// ============================================================================
// Exoplanet.md — Panel D: NASA Mission-Control BLS Periodogram & Sensitivity Sim
// Calibrated Palette, Top-3 Peak Comb Pins, Harmonic Ghosts & Detectability Gauge
// ============================================================================

import {
  COLORS,
  STAGE_INDEX,
  clamp,
  escapeHtml,
  fmtNum,
  fmtPpm,
  getBestPass,
  safeNum,
  setupHiDPICanvas,
  shortStatus,
  statusColor,
  statusCssClass,
} from '../constants.js';

export class BlsWaterfallPanel {
  constructor(onSelectPass) {
    this.canvas = document.getElementById('canvas-bls');
    this.simCanvas = document.getElementById('canvas-sensitivity-sim');
    this.passTabsEl = document.getElementById('bls-pass-tabs');
    this.scaleBtn = document.getElementById('btn-bls-scale');
    this.modeTabsEl = document.getElementById('bls-mode-tabs');
    this.panePeriodogram = document.getElementById('bls-pane-periodogram');
    this.paneSim = document.getElementById('bls-pane-sim');

    this.sliderRp = document.getElementById('sim-slider-rp');
    this.sliderP = document.getElementById('sim-slider-p');
    this.valRp = document.getElementById('sim-val-rp');
    this.valP = document.getElementById('sim-val-p');
    this.simMetricsEl = document.getElementById('sim-metrics-strip');

    this.onSelectPass = onSelectPass || (() => {});

    this.mode = 'periodogram'; // 'periodogram' | 'sim'
    this.logScale = true;
    this.simRp = 1.5;
    this.simP = 4.2;
    this._lastTabsKey = '';
    this._ootCache = new Map();
    this._blsHoverPos = null;

    this._bindEvents();
  }

  _bindEvents() {
    if (this.scaleBtn) {
      this.scaleBtn.addEventListener('click', () => {
        this.logScale = !this.logScale;
        this.scaleBtn.textContent = this.logScale ? 'LOG P' : 'LIN P';
      });
    }

    if (this.modeTabsEl) {
      this.modeTabsEl.querySelectorAll('button[data-bls-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.mode = btn.dataset.blsMode || 'periodogram';
          this.modeTabsEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
          this.panePeriodogram?.classList.toggle('hidden', this.mode !== 'periodogram');
          this.paneSim?.classList.toggle('hidden', this.mode !== 'sim');
          this.scaleBtn?.classList.toggle('hidden', this.mode !== 'periodogram');
        });
      });
    }

    this.sliderRp?.addEventListener('input', () => {
      this.simRp = Number(this.sliderRp.value) || 1.5;
      if (this.valRp) this.valRp.textContent = `${this.simRp.toFixed(1)} R⊕`;
    });
    this.sliderP?.addEventListener('input', () => {
      this.simP = Number(this.sliderP.value) || 4.2;
      if (this.valP) this.valP.textContent = `${this.simP.toFixed(1)} d`;
    });

    if (this.canvas) {
      this.canvas.style.cursor = 'crosshair';
      this.canvas.addEventListener('pointermove', (e) => {
        const rect = this.canvas.getBoundingClientRect();
        this._blsHoverPos = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      });
      this.canvas.addEventListener('pointerleave', () => {
        this._blsHoverPos = null;
      });
    }
  }

  render(snapshot, selectedPassIdx) {
    const target = snapshot?.target;
    const stageIdx = snapshot?.stageIdx ?? 11;
    const stageProgress = snapshot?.stageProgress ?? 1;
    const passes = Array.isArray(target?.passes) ? target.passes : [];
    const activePass = getBestPass(target, selectedPassIdx);
    const activePassIdx = activePass ? passes.indexOf(activePass) : 0;

    if (this.mode === 'sim') {
      this._renderSensitivitySim(target, activePass);
      return;
    }

    this._renderPassTabs(target, passes, activePassIdx, stageIdx);
    this._renderPeriodogram(target, passes, activePass, stageIdx, stageProgress);
  }

  _estimateStarOotPpm(target, pass) {
    if (!target) return 900;
    if (this._ootCache.has(target.ticId)) return this._ootCache.get(target.ticId);

    const sec0 = (target.sectors || [])[0];
    const det = sec0?.lightcurve?.detPdc;
    let ootPpm = null;
    if (Array.isArray(det) && det.length > 20) {
      const diffs = [];
      for (let i = 1; i < det.length; i++) {
        const a = safeNum(det[i], null);
        const b = safeNum(det[i - 1], null);
        if (a !== null && b !== null) diffs.push(Math.abs(a - b) * 1e6 / Math.SQRT2);
      }
      if (diffs.length > 10) {
        diffs.sort((a, b) => a - b);
        const mad = diffs[Math.floor(diffs.length * 0.5)] * 1.4826;
        ootPpm = clamp(mad * 1.35, 180, 12000);
      }
    }
    if (ootPpm === null && safeNum(pass?.depthErrPpm, null) !== null) {
      ootPpm = clamp(Number(pass.depthErrPpm) * 14, 250, 9000);
    }
    if (ootPpm === null) {
      const tmag = safeNum(target.star?.tmag, 10.5);
      ootPpm = clamp(180 * Math.pow(10, 0.2 * (tmag - 8.0)), 180, 8000);
    }
    this._ootCache.set(target.ticId, ootPpm);
    return ootPpm;
  }

  _renderSensitivitySim(target, pass) {
    const star = target?.star || {};
    const rStar = clamp(safeNum(star.radiusRsun, 0.45), 0.11, 2.2);
    const mStar = clamp(Math.pow(rStar, 1.05), 0.1, 1.5);
    const sectors = Array.isArray(target?.sectors) ? target.sectors : [];
    const baselineDays = sectors.reduce((acc, s) => acc + (safeNum(s.exposureDays, 24) || 24), 0) || 25;
    const ootPpm = this._estimateStarOotPpm(target, pass);

    const rpRsun = this.simRp / 109.076;
    const depthPpm = Math.pow(rpRsun / rStar, 2) * 1e6;
    const aAu = Math.pow(Math.pow(this.simP / 365.25, 2) * mStar, 1 / 3);
    const aRsun = aAu * 215.032;
    const t14Hours = clamp((rStar * this.simP * 24 / (Math.PI * Math.max(1.2, aRsun))) * Math.sqrt(1 - 0.35 * 0.35), 0.3, 10);
    const nTransits = Math.max(1, Math.floor(baselineDays / this.simP));
    const cadencesPerTransit = Math.max(4, (t14Hours * 60) / 2.0);
    const nInTotal = nTransits * cadencesPerTransit;
    const predSnr = (depthPpm / Math.max(50, ootPpm)) * Math.sqrt(nInTotal);

    const verdict = predSnr >= 8.0 ? 'DETECTABLE' : predSnr >= 6.0 ? 'MARGINAL' : 'SUB-THRESHOLD';
    const vCls = predSnr >= 8.0 ? 'status-PROMISING' : predSnr >= 6.0 ? 'status-MARGINAL' : 'status-NULL';

    if (this.simMetricsEl) {
      this.simMetricsEl.innerHTML =
        `<span>DEP <b>${fmtPpm(depthPpm)} ppm</b></span>` +
        `<span>DUR <b>${t14Hours.toFixed(2)}h</b></span>` +
        `<span>N_TR <b>${nTransits}</b> (${baselineDays.toFixed(0)}d)</span>` +
        `<span>σ_2m <b>${Math.round(ootPpm)} ppm</b></span>` +
        `<span>SNR <b>${predSnr.toFixed(1)}σ</b> <span class="ledger-status-tag ${vCls}">${verdict}</span></span>`;
    }

    const res = setupHiDPICanvas(this.simCanvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const padL = 40;
    const padR = 10;
    const padT = 18;
    const padB = 20;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);

    const winHours = Math.max(4.5, t14Hours * 4.0);
    const halfWin = winHours * 0.5;
    const mapX = (dtH) => padL + ((dtH + halfWin) / winHours) * plotW;

    const binSigma = ootPpm / Math.sqrt(Math.max(1, nTransits * 3));
    const ySpan = Math.max(depthPpm * 1.72, binSigma * 3.8, 350);
    const yMin = -ySpan;
    const yMax = ySpan * 0.52;
    const mapY = (ppm) => padT + ((yMax - clamp(ppm, yMin, yMax)) / (yMax - yMin)) * plotH;

    // Subtle gridlines
    ctx.strokeStyle = COLORS.gridSoft;
    ctx.lineWidth = 0.7;
    for (const frac of [0, 0.5, 1]) {
      const gy = padT + frac * plotH;
      ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(w - padR, gy); ctx.stroke();
    }

    const halfDur = t14Hours * 0.5;
    const tx0 = mapX(-halfDur);
    const tx1 = mapX(halfDur);
    const toneCol = predSnr >= 8.0 ? COLORS.green : predSnr >= 6.0 ? COLORS.amber : COLORS.muted;

    // Shaded T14 transit window + ±1σ band
    ctx.fillStyle = predSnr >= 8.0 ? 'rgba(34, 197, 94, 0.08)' : predSnr >= 6.0 ? 'rgba(245, 158, 11, 0.08)' : 'rgba(124, 139, 159, 0.07)';
    ctx.fillRect(tx0, padT, Math.max(2, tx1 - tx0), plotH);

    ctx.fillStyle = 'rgba(56, 189, 248, 0.05)';
    ctx.fillRect(padL, mapY(binSigma), plotW, Math.max(2, mapY(-binSigma) - mapY(binSigma)));

    // Zero baseline
    ctx.strokeStyle = 'rgba(124, 139, 159, 0.38)';
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, mapY(0));
    ctx.lineTo(w - padR, mapY(0));
    ctx.stroke();
    ctx.setLineDash([]);

    // Deterministic simulated scatter points
    const seedBase = parseInt(String(target?.ticId || '12345').slice(-5), 10) || 42;
    const nPts = 96;
    for (let i = 0; i < nPts; i++) {
      const dtH = -halfWin + (i / (nPts - 1)) * winHours;
      const u1 = Math.abs(Math.sin((i + 1) * 12.9898 + seedBase) * 43758.5453) % 1;
      const u2 = Math.abs(Math.sin((i + 1) * 78.233 + seedBase * 1.7) * 24634.6345) % 1;
      const gauss = Math.sqrt(-2 * Math.log(Math.max(1e-4, u1))) * Math.cos(2 * Math.PI * u2);
      const inTr = Math.abs(dtH) <= halfDur;
      const model = inTr ? -depthPpm : 0;
      const yVal = model + gauss * binSigma;
      const x = mapX(dtH);
      const y = mapY(yVal);
      ctx.fillStyle = inTr ? 'rgba(34, 197, 94, 0.65)' : 'rgba(56, 189, 248, 0.48)';
      ctx.fillRect(x - 1.3, y - 1.3, 2.6, 2.6);
    }

    // Dual-pass glowing trapezoid transit model curve
    const ingressPx = Math.min(8, (tx1 - tx0) * 0.16);
    const traceModel = () => {
      ctx.beginPath();
      ctx.moveTo(padL, mapY(0));
      ctx.lineTo(tx0, mapY(0));
      ctx.lineTo(tx0 + ingressPx, mapY(-depthPpm));
      ctx.lineTo(tx1 - ingressPx, mapY(-depthPpm));
      ctx.lineTo(tx1, mapY(0));
      ctx.lineTo(w - padR, mapY(0));
    };
    ctx.strokeStyle = predSnr >= 8.0 ? 'rgba(34, 197, 94, 0.28)' : predSnr >= 6.0 ? 'rgba(245, 158, 11, 0.26)' : 'rgba(124, 139, 159, 0.2)';
    ctx.lineWidth = 4.0;
    traceModel();
    ctx.stroke();

    ctx.strokeStyle = toneCol;
    ctx.lineWidth = 1.5;
    traceModel();
    ctx.stroke();

    // Inline ΔF (ppm) vertical depth bracket inside dip
    const y0 = mapY(0);
    const yDep = mapY(-depthPpm);
    const midX = (tx0 + tx1) * 0.5;
    if (yDep - y0 > 8) {
      ctx.save();
      ctx.strokeStyle = toneCol;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(midX, y0 + 1); ctx.lineTo(midX, yDep - 1);
      ctx.moveTo(midX - 3, y0 + 1); ctx.lineTo(midX + 3, y0 + 1);
      ctx.moveTo(midX - 3, yDep - 1); ctx.lineTo(midX + 3, yDep - 1);
      ctx.stroke();
      ctx.fillStyle = toneCol;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.fillText(`ΔF ${fmtPpm(depthPpm)}ppm`, clamp(midX + 5, padL + 2, w - 66), (y0 + yDep) * 0.5 + 3);
      ctx.restore();
    }

    // Inline T14 horizontal duration bracket bar beneath dip
    const durBarY = Math.min(padT + plotH - 4, yDep + 10);
    if (tx1 - tx0 > 12) {
      ctx.save();
      ctx.strokeStyle = COLORS.cyan;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tx0, durBarY); ctx.lineTo(tx1, durBarY);
      ctx.moveTo(tx0, durBarY - 3); ctx.lineTo(tx0, durBarY + 3);
      ctx.moveTo(tx1, durBarY - 3); ctx.lineTo(tx1, durBarY + 3);
      ctx.stroke();
      ctx.fillStyle = COLORS.cyan;
      ctx.font = '7px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`T14 ${t14Hours.toFixed(2)}h`, midX, durBarY - 2);
      ctx.textAlign = 'left';
      ctx.restore();
    }

    // Compact DETECTABILITY gauge bar (top-right inside canvas)
    const gW = 108;
    const gH = 22;
    const gx = w - padR - gW - 2;
    const gy = padT + 2;
    ctx.fillStyle = 'rgba(7, 9, 13, 0.92)';
    ctx.fillRect(gx, gy, gW, gH);
    ctx.strokeStyle = COLORS.grid;
    ctx.strokeRect(gx, gy, gW, gH);

    ctx.font = '7px "JetBrains Mono", monospace';
    ctx.fillStyle = toneCol;
    ctx.fillText(`${verdict} ${predSnr.toFixed(1)}σ`, gx + 4, gy + 9);

    const barX = gx + 4;
    const barY = gy + 13;
    const barW = gW - 8;
    const barFillW = clamp((predSnr / 16.0) * barW, 2, barW);
    const thrX = barX + (8.0 / 16.0) * barW;
    ctx.fillStyle = '#0F1520';
    ctx.fillRect(barX, barY, barW, 5);
    ctx.fillStyle = toneCol;
    ctx.fillRect(barX, barY, barFillW, 5);
    ctx.strokeStyle = '#F1F5F9';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(thrX, barY - 1); ctx.lineTo(thrX, barY + 6);
    ctx.stroke();

    // Axes & header note
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`+${Math.round(yMax)}`, padL - 3, padT + 6);
    ctx.fillText('0', padL - 3, y0 + 2.5);
    ctx.fillText(`${Math.round(yMin)}`, padL - 3, padT + plotH);

    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.inkSec;
    ctx.fillText(`INJECT ${this.simRp.toFixed(1)}R⊕ @ ${this.simP.toFixed(1)}d (R★=${rStar.toFixed(2)}R☉)`, padL + 4, padT + 9);
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'center';
    ctx.fillText(`Δt = ±${halfWin.toFixed(1)}h (PHASE-FOLDED SIM)`, padL + plotW * 0.5, h - 4);
    ctx.textAlign = 'left';
  }

  _renderPassTabs(target, passes, activePassIdx, stageIdx) {
    if (!this.passTabsEl) return;
    const key = `${target?.ticId}|${activePassIdx}|${passes.length}|${stageIdx >= STAGE_INDEX.BLS_SCAN ? 1 : 0}`;
    if (this._lastTabsKey === key) return;
    this._lastTabsKey = key;

    if (!passes.length) {
      this.passTabsEl.innerHTML = '<div class="pass-tab-row muted">NO BLS PASSES RECORDED</div>';
      return;
    }

    const p1Period = safeNum(passes[0]?.periodDays, null);
    let html = '';
    passes.forEach((p, idx) => {
      const isActive = idx === activePassIdx;
      const pVal = safeNum(p.periodDays, null);
      const beatLobe = idx > 0 && p1Period && pVal && Math.abs(pVal - p1Period) / p1Period < 0.015;
      const singleEvt = safeNum(p.maxSingleFrac, 0) >= 0.95;
      const badgeCls = statusCssClass(p.status);
      const extra = singleEvt ? `<span style="color:${COLORS.amber}"> [1-EVT MASK]</span>`
        : beatLobe ? `<span style="color:${COLORS.amber}"> [⚠ BEAT LOBE]</span>`
        : p.harm ? `<span style="color:${COLORS.indigo}"> [MMR ${escapeHtml(p.harmRatio || 'ALIAS')}]</span>` : '';

      html += `
        <button type="button" class="pass-tab-row${isActive ? ' active' : ''}" data-pass-idx="${idx}">
          <span><span class="pass-tag">P${p.pass ?? idx + 1}</span> · ${fmtNum(pVal, 4, 'd')} · ${fmtPpm(p.depthPpm)} ppm${extra}</span>
          <span>SNR ${fmtNum(p.snr, 1)} · SDE ${fmtNum(p.sde, 1)} <span class="ledger-status-tag ${badgeCls}">${shortStatus(p.status)}</span></span>
        </button>`;
    });
    this.passTabsEl.innerHTML = html;
    this.passTabsEl.querySelectorAll('button[data-pass-idx]').forEach((btn) => {
      btn.addEventListener('click', () => this.onSelectPass(Number(btn.dataset.passIdx)));
    });
  }

  _renderPeriodogram(target, passes, pass, stageIdx, stageProgress) {
    const res = setupHiDPICanvas(this.canvas);
    if (!res) return;
    const { ctx, w, h } = res;

    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    if (stageIdx < STAGE_INDEX.BLS_SCAN) {
      ctx.fillStyle = COLORS.muted;
      ctx.font = '9.5px "JetBrains Mono", monospace';
      ctx.fillText('BLS PERIODOGRAM STANDBY (AWAITING PREPROCESSING)…', 10, h * 0.5);
      return;
    }

    const curve = pass?.blsCurve;
    const pArr = Array.isArray(curve?.p) ? curve.p : [];
    const snrArr = Array.isArray(curve?.snr) ? curve.snr : [];

    const padL = 34;
    const padR = 10;
    const padT = 16;
    const padB = 18;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);

    const pMin = pArr.length ? Math.max(0.25, safeNum(pArr[0], 0.4)) : 0.4;
    const pMax = pArr.length ? Math.max(pMin + 1, safeNum(pArr[pArr.length - 1], 15)) : 15.0;

    const mapX = (pv) => {
      const p = clamp(pv, pMin, pMax);
      if (this.logScale) {
        return padL + ((Math.log10(p) - Math.log10(pMin)) / Math.max(1e-4, Math.log10(pMax) - Math.log10(pMin))) * plotW;
      }
      return padL + ((p - pMin) / (pMax - pMin)) * plotW;
    };

    const unmapX = (px) => {
      const frac = clamp((px - padL) / plotW, 0, 1);
      if (this.logScale) {
        return Math.pow(10, Math.log10(pMin) + frac * (Math.log10(pMax) - Math.log10(pMin)));
      }
      return pMin + frac * (pMax - pMin);
    };

    const peakSnr = safeNum(pass?.snr, 0) || 0;
    let maxSnr = Math.max(10, peakSnr * 1.14);
    for (let i = 0; i < snrArr.length; i++) {
      const v = safeNum(snrArr[i], 0);
      if (v > maxSnr) maxSnr = v * 1.1;
    }
    const mapY = (v) => padT + ((maxSnr - clamp(v, 0, maxSnr)) / maxSnr) * plotH;

    // Subtle highlighted SNR/SDE >= 7.0 detection zone at top
    if (7.0 < maxSnr) {
      const y7 = mapY(7.0);
      ctx.fillStyle = 'rgba(34, 197, 94, 0.045)';
      ctx.fillRect(padL, padT, plotW, Math.max(0, y7 - padT));
    }

    // Background horizontal grid
    ctx.strokeStyle = COLORS.gridSoft;
    ctx.lineWidth = 0.75;
    for (const frac of [0, 0.33, 0.66, 1]) {
      const gy = padT + frac * plotH;
      ctx.beginPath();
      ctx.moveTo(padL, gy);
      ctx.lineTo(w - padR, gy);
      ctx.stroke();
    }

    // 13.7d TESS Spacecraft Orbit Alias Hazard Band (12.7 - 14.7d)
    if (pMax >= 12.7 && pMin <= 14.7) {
      const hx0 = mapX(Math.max(pMin, 12.7));
      const hx1 = mapX(Math.min(pMax, 14.7));
      ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
      ctx.fillRect(hx0, padT, Math.max(2, hx1 - hx0), plotH);
      ctx.fillStyle = COLORS.red;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.fillText('13.7d ORBIT', Math.min(hx0 + 2, w - 58), padT + 9);
    }

    // P_rot harmonic markers (1x, 2x)
    const rotP = safeNum(target?.rotationSpectrum?.peakPeriod, null)
      || safeNum((target?.sectors || []).find((s) => safeNum(s.rotP, null) !== null)?.rotP, null);
    if (rotP && rotP > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
      ctx.setLineDash([2, 3]);
      for (const mult of [1, 2]) {
        const rp = rotP * mult;
        if (rp >= pMin && rp <= pMax) {
          const rx = mapX(rp);
          ctx.beginPath();
          ctx.moveTo(rx, padT);
          ctx.lineTo(rx, padT + plotH);
          ctx.stroke();
          ctx.fillStyle = COLORS.amber;
          ctx.font = '7.5px "JetBrains Mono", monospace';
          ctx.fillText(mult === 1 ? 'Prot' : '2×Prot', rx + 2, padT + 18);
        }
      }
      ctx.restore();
    }

    // Threshold guides
    const drawGuide = (val, color, label) => {
      if (val > maxSnr) return;
      const gy = mapY(val);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(padL, gy);
      ctx.lineTo(w - padR, gy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.fillText(label, padL + 3, gy - 2);
      ctx.restore();
    };
    drawGuide(7.0, 'rgba(245, 158, 11, 0.68)', 'THR 7.0');
    drawGuide(8.0, 'rgba(34, 197, 94, 0.62)', 'PROM 8.0');

    const isScanning = stageIdx === STAGE_INDEX.BLS_SCAN;
    const sweepFrac = isScanning ? clamp(stageProgress, 0.05, 1) : 1;
    const sweepX = padL + sweepFrac * plotW;

    // BLS Spectrum with translucent calibrated NASA fill + dual-pass stroke
    if (pArr.length >= 2 && snrArr.length === pArr.length) {
      ctx.save();
      if (isScanning) {
        ctx.beginPath();
        ctx.rect(padL, padT, sweepX - padL, plotH);
        ctx.clip();
      }
      ctx.beginPath();
      for (let i = 0; i < pArr.length; i++) {
        const x = mapX(safeNum(pArr[i], pMin));
        const y = mapY(safeNum(snrArr[i], 0));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      ctx.save();
      ctx.lineTo(mapX(safeNum(pArr[pArr.length - 1], pMax)), padT + plotH);
      ctx.lineTo(mapX(safeNum(pArr[0], pMin)), padT + plotH);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
      grad.addColorStop(0, 'rgba(34, 197, 94, 0.22)');
      grad.addColorStop(0.55, 'rgba(56, 189, 248, 0.14)');
      grad.addColorStop(1, 'rgba(7, 9, 13, 0)');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.lineWidth = 3.0;
      ctx.stroke();

      ctx.strokeStyle = COLORS.cyan;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    } else if (pass && safeNum(pass.periodDays, null) !== null) {
      const px = mapX(pass.periodDays);
      ctx.strokeStyle = COLORS.cyan;
      ctx.beginPath();
      ctx.moveTo(padL, mapY(2.2));
      ctx.lineTo(px - 3, mapY(2.4));
      ctx.lineTo(px, mapY(safeNum(pass.snr, 8)));
      ctx.lineTo(px + 3, mapY(2.4));
      ctx.lineTo(w - padR, mapY(2.2));
      ctx.stroke();
    }

    if (isScanning && sweepFrac < 0.99) {
      ctx.strokeStyle = COLORS.green;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(sweepX, padT);
      ctx.lineTo(sweepX, padT + plotH);
      ctx.stroke();
    }

    // Secondary Peak Comb Pins (P2, P3 from multi-pass recoveries OR distinct local BLS maxima above noise!)
    const bestP = safeNum(pass?.periodDays, null);
    const secondaryPins = [];
    if (Array.isArray(passes) && passes.length > 1) {
      for (const op of passes) {
        if (op === pass) continue;
        const opP = safeNum(op.periodDays, null);
        const opSnr = safeNum(op.snr, 0) || 0;
        if (opP !== null && opP >= pMin && opP <= pMax && opSnr >= 5.0) {
          secondaryPins.push({ p: opP, snr: opSnr, label: `P${op.pass ?? '?'}`, color: statusColor(op.status) });
        }
      }
    } else if (pArr.length >= 10 && snrArr.length === pArr.length) {
      // Find up to 2 distinct secondary local maxima above SNR 5.5
      const cands = [];
      for (let i = 2; i < snrArr.length - 2; i++) {
        const v = safeNum(snrArr[i], 0);
        if (v < 5.5) continue;
        if (v >= safeNum(snrArr[i - 1], 0) && v >= safeNum(snrArr[i + 1], 0) && v >= safeNum(snrArr[i - 2], 0) && v >= safeNum(snrArr[i + 2], 0)) {
          const pv = safeNum(pArr[i], 0);
          if (bestP && Math.abs(pv - bestP) / bestP < 0.08) continue;
          cands.push({ p: pv, snr: v });
        }
      }
      cands.sort((a, b) => b.snr - a.snr);
      for (const c of cands) {
        if (secondaryPins.length >= 2) break;
        if (secondaryPins.some((sp) => Math.abs(sp.p - c.p) / c.p < 0.08)) continue;
        secondaryPins.push({ p: c.p, snr: c.snr, label: `P${secondaryPins.length + 2}`, color: COLORS.amber });
      }
    }

    for (const pin of secondaryPins.slice(0, 2)) {
      const px = mapX(pin.p);
      if (isScanning && px > sweepX) continue;
      const py = mapY(pin.snr);
      ctx.save();
      ctx.strokeStyle = pin.color;
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(px, py - 2);
      ctx.lineTo(px, Math.max(padT + 9, py - 10));
      ctx.stroke();
      ctx.fillStyle = pin.color;
      ctx.fillRect(px - 2, py - 2, 4, 4);
      ctx.font = '7px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(pin.label, px, Math.max(padT + 8, py - 12));
      ctx.restore();
    }

    // Active Pass Peak Diamond
    if (bestP !== null && bestP >= pMin && bestP <= pMax) {
      const bx = mapX(bestP);
      if (!isScanning || bx <= sweepX) {
        const by = mapY(safeNum(pass.snr, 0));
        const col = statusColor(pass.status);
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.007);
        const dR = 4.0 + pulse * 1.2;

        ctx.save();
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.25 + 0.22 * pulse;
        ctx.beginPath();
        ctx.moveTo(bx, by - dR - 2);
        ctx.lineTo(bx + dR + 2, by);
        ctx.lineTo(bx, by + dR + 2);
        ctx.lineTo(bx - dR - 2, by);
        ctx.closePath();
        ctx.fill();

        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.moveTo(bx, by - 3.8);
        ctx.lineTo(bx + 3.8, by);
        ctx.lineTo(bx, by + 3.8);
        ctx.lineTo(bx - 3.8, by);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // Interactive Hover Crosshair + ½P, 2P, 3P Harmonic Alias Ghosts
    if (this._blsHoverPos && this._blsHoverPos.x >= padL && this._blsHoverPos.x <= w - padR && this._blsHoverPos.y >= padT && this._blsHoverPos.y <= padT + plotH) {
      const hoverP = unmapX(this._blsHoverPos.x);
      let dispP = hoverP;
      let dispSnr = null;
      if (pArr.length >= 2 && snrArr.length === pArr.length) {
        const idx = findNearestIdx(pArr, hoverP);
        dispP = safeNum(pArr[idx], hoverP);
        dispSnr = safeNum(snrArr[idx], 0);
      }
      const hx = mapX(dispP);

      ctx.save();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.58)';
      ctx.setLineDash([2, 3]);
      ctx.lineWidth = 0.9;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.fillStyle = COLORS.amber;
      for (const [mult, lbl] of [[0.5, '½P'], [2, '2P'], [3, '3P']]) {
        const hp = dispP * mult;
        if (hp >= pMin && hp <= pMax) {
          const gx = mapX(hp);
          ctx.beginPath();
          ctx.moveTo(gx, padT);
          ctx.lineTo(gx, padT + plotH);
          ctx.stroke();
          ctx.fillText(lbl, gx + 2, padT + plotH - 4);
        }
      }

      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.stroke();

      if (dispSnr !== null) {
        const hy = mapY(dispSnr);
        ctx.fillStyle = COLORS.cyan;
        ctx.fillRect(hx - 2.5, hy - 2.5, 5, 5);
      }

      const hTxt = `P ${dispP.toFixed(4)}d${dispSnr !== null ? ` · SNR ${dispSnr.toFixed(1)}` : ''}`;
      ctx.font = '8px "JetBrains Mono", monospace';
      const tw = ctx.measureText(hTxt).width + 10;
      const rx = hx + tw + 8 < w - padR ? hx + 6 : Math.max(padL + 2, hx - tw - 6);
      const ry = padT + 2;
      ctx.fillStyle = 'rgba(7, 9, 13, 0.94)';
      ctx.fillRect(rx, ry, tw, 15);
      ctx.strokeStyle = COLORS.cyan;
      ctx.strokeRect(rx, ry, tw, 15);
      ctx.fillStyle = COLORS.cyan;
      ctx.fillText(hTxt, rx + 5, ry + 10.5);
      ctx.restore();
    } else if (pass && bestP !== null) {
      const boxW = 114;
      const boxH = 34;
      const bx = w - padR - boxW - 2;
      const by = padT + 2;
      ctx.fillStyle = 'rgba(11, 15, 21, 0.92)';
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = COLORS.grid;
      ctx.strokeRect(bx, by, boxW, boxH);
      ctx.fillStyle = COLORS.cyan;
      ctx.font = '8px "JetBrains Mono", monospace';
      ctx.fillText(`P = ${fmtNum(bestP, 5)} d`, bx + 5, by + 11);
      ctx.fillStyle = COLORS.inkSec;
      ctx.fillText(`SDE ${fmtNum(pass.sde, 1)} · SNR ${fmtNum(pass.snr, 1)}`, bx + 5, by + 21);
      ctx.fillStyle = COLORS.muted;
      ctx.fillText(`DUR ${fmtNum(pass.durationHours, 2)}h · ${fmtPpm(pass.depthPpm)}ppm`, bx + 5, by + 30);
    }

    // Crisp SNR/SDE Y-axis ticks & P (days) X-axis ticks
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    for (const [yv, lbl] of [[padT, `${Math.round(maxSnr)}`], [padT + plotH * 0.5, `${Math.round(maxSnr * 0.5)}`], [padT + plotH, '0']]) {
      ctx.beginPath();
      ctx.moveTo(padL - 3, yv);
      ctx.lineTo(padL, yv);
      ctx.stroke();
      const ly = yv === padT ? yv + 6 : (yv === padT + plotH ? yv - 1 : yv + 2.5);
      ctx.fillText(lbl, padL - 5, ly);
    }

    ctx.textAlign = 'center';
    const xTicks = [0.5, 1, 2, 3, 5, 8, 12, 15].filter((v) => v >= pMin && v <= pMax);
    let lastTx = -100;
    for (const xt of xTicks) {
      const tx = mapX(xt);
      if (tx - lastTx < 26) continue;
      lastTx = tx;
      ctx.beginPath();
      ctx.moveTo(tx, padT + plotH);
      ctx.lineTo(tx, padT + plotH + 3);
      ctx.stroke();
      ctx.fillText(`${xt}d`, tx, h - 3);
    }
    ctx.textAlign = 'left';
  }
}

function findNearestIdx(arr, targetVal) {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (safeNum(arr[mid], -1e9) < targetVal) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(safeNum(arr[lo - 1], 0) - targetVal) < Math.abs(safeNum(arr[lo], 0) - targetVal)) {
    return lo - 1;
  }
  return lo;
}
