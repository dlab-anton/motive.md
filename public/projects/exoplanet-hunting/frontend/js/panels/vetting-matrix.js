// ============================================================================
// Exoplanet.md — Panel E: NASA Mission-Control Phase-Fold, Secondary & 8-Gate Matrix
// Calibrated Palette, ±T14/2 Ingress/Egress, Δt(hr) Axis, ±3σ Hatched Sec & Sector Bars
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
  statusCssClass,
} from '../constants.js';

export class VettingMatrixPanel {
  constructor(onSelectTransitEpoch) {
    this.onSelectTransitEpoch = onSelectTransitEpoch || (() => {});

    this.mainCanvas = document.getElementById('canvas-phase-fold');
    this.secCanvas = document.getElementById('canvas-phase-sec');
    this.gateGridEl = document.getElementById('vet-gate-grid');
    this.durPillEl = document.getElementById('phys-dur-pill');
    this.protPillEl = document.getElementById('phys-prot-pill');
    this.perSecBarsEl = document.getElementById('per-sector-bars');
    this.holdoutCardEl = document.getElementById('holdout-card');
    this.foldMultGroup = document.getElementById('fold-mult-group');

    this.subTabsEl = document.getElementById('vet-subtabs');
    this.paneFold = document.getElementById('vet-pane-fold');
    this.paneGallery = document.getElementById('vet-pane-gallery');
    this.paneHoldout = document.getElementById('vet-pane-holdout');
    this.galleryGridEl = document.getElementById('transit-gallery-grid');
    this.holdoutDetailEl = document.getElementById('holdout-detail-view');

    this.activeTab = 'fold';
    this.foldMult = 1;
    this.selectedTransitEpoch = null;
    this._foldHoverPos = null;
    this._lastMatrixKey = '';
    this._lastGalleryKey = '';
    this._lastHoldoutDetailKey = '';

    this._bindEvents();
  }

  _bindEvents() {
    if (this.foldMultGroup) {
      this.foldMultGroup.querySelectorAll('button[data-mult]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.foldMult = Number(btn.dataset.mult) || 1;
          this.foldMultGroup.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
        });
      });
    }

    if (this.subTabsEl) {
      this.subTabsEl.querySelectorAll('button[data-vet-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.activeTab = btn.dataset.vetTab || 'fold';
          this.subTabsEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
          this.paneFold?.classList.toggle('hidden', this.activeTab !== 'fold');
          this.paneGallery?.classList.toggle('hidden', this.activeTab !== 'gallery');
          this.paneHoldout?.classList.toggle('hidden', this.activeTab !== 'holdout');
          this.foldMultGroup?.classList.toggle('hidden', this.activeTab !== 'fold');
          this._lastGalleryKey = '';
          this._lastHoldoutDetailKey = '';
        });
      });
    }

    if (this.mainCanvas) {
      this.mainCanvas.style.cursor = 'crosshair';
      this.mainCanvas.addEventListener('pointermove', (e) => {
        const rect = this.mainCanvas.getBoundingClientRect();
        this._foldHoverPos = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      });
      this.mainCanvas.addEventListener('pointerleave', () => {
        this._foldHoverPos = null;
      });
    }
  }

  render(snapshot, selectedPassIdx) {
    const target = snapshot?.target;
    const stageIdx = snapshot?.stageIdx ?? 11;
    const stageProgress = snapshot?.stageProgress ?? 1;
    const pass = getBestPass(target, selectedPassIdx);

    const revealedGates = stageIdx < STAGE_INDEX.VET_8GATE
      ? 0
      : stageIdx === STAGE_INDEX.VET_8GATE
        ? Math.max(1, Math.ceil(stageProgress * 8))
        : 8;

    if (this.activeTab === 'gallery') {
      this._renderTransitGallery(target, pass);
    } else if (this.activeTab === 'holdout') {
      this._renderHoldoutDetail(target, pass);
    } else {
      this._renderPhaseFold(pass, stageIdx);
      this._renderSecondaryInset(pass, stageIdx);
    }

    const key = `${target?.ticId}|${pass?.pass ?? 0}|${revealedGates}|${stageIdx >= STAGE_INDEX.VET_8GATE ? 1 : 0}`;
    if (key !== this._lastMatrixKey) {
      this._lastMatrixKey = key;
      this._renderGateMatrix(target, pass, revealedGates);
      this._renderPhysicsFooter(target, pass, stageIdx);
      this._renderHoldoutCard(target, stageIdx);
    }
  }

  _getTransitCutouts(target, pass) {
    if (Array.isArray(pass?.individualTransits) && pass.individualTransits.length > 0) {
      return pass.individualTransits;
    }
    const pDays = safeNum(pass?.periodDays, null);
    const t0 = safeNum(pass?.epochBjdTdb, null);
    const durH = safeNum(pass?.durationHours, 2.0) || 2.0;
    if (!pDays || pDays <= 0 || t0 === null) return [];

    const cutouts = [];
    const halfWinD = Math.max(0.18, (durH / 24) * 3.0);
    for (const sec of (target?.sectors || [])) {
      const lc = sec.lightcurve;
      if (!lc || !Array.isArray(lc.t) || !Array.isArray(lc.detPdc)) continue;
      const t0Ref = safeNum(lc.t0Ref, 0);
      const tMin = lc.t[0] + t0Ref;
      const tMax = lc.t[lc.t.length - 1] + t0Ref;
      const kStart = Math.ceil((tMin - t0) / pDays);
      const kEnd = Math.floor((tMax - t0) / pDays);
      for (let k = kStart; k <= kEnd && cutouts.length < 12; k++) {
        const bjd = t0 + k * pDays;
        const dtH = [];
        const ppm = [];
        let inSum = 0;
        let inCnt = 0;
        for (let i = 0; i < lc.t.length; i++) {
          const dtD = (lc.t[i] + t0Ref) - bjd;
          if (Math.abs(dtD) <= halfWinD) {
            const valPpm = (safeNum(lc.detPdc[i], 1) - 1) * 1e6;
            dtH.push(Number((dtD * 24).toFixed(3)));
            ppm.push(Math.round(valPpm));
            if (Math.abs(dtD * 24) <= durH * 0.5) {
              inSum += valPpm;
              inCnt += 1;
            }
          }
        }
        if (dtH.length >= 3) {
          const dep = inCnt > 0 ? Math.round(-inSum / inCnt) : Math.round(safeNum(pass.depthPpm, 0) || 0);
          cutouts.push({
            epoch: k,
            bjd: Number(bjd.toFixed(4)),
            sector: sec.sector,
            isOdd: Math.abs(k) % 2 === 1,
            depthPpm: dep,
            snr: pass.depthErrPpm ? Number((dep / Math.max(10, pass.depthErrPpm * 2)).toFixed(1)) : null,
            dtH,
            ppm,
          });
        }
      }
    }
    return cutouts;
  }

  _renderTransitGallery(target, pass) {
    if (!this.galleryGridEl) return;
    const key = `${target?.ticId}|${pass?.pass ?? 0}|${this.selectedTransitEpoch}`;
    if (key === this._lastGalleryKey) return;
    this._lastGalleryKey = key;

    const cutouts = this._getTransitCutouts(target, pass);
    if (!cutouts.length) {
      this.galleryGridEl.innerHTML = '<div class="muted" style="padding:12px">No individual transit epochs available for this pass.</div>';
      return;
    }

    this.galleryGridEl.innerHTML = cutouts.slice(0, 12).map((tr, idx) => {
      const isOdd = Boolean(tr.isOdd);
      const col = isOdd ? COLORS.cyan : COLORS.amber;
      const isSel = this.selectedTransitEpoch !== null && Math.abs(this.selectedTransitEpoch - tr.bjd) < 0.01;
      const svg = buildMiniTransitSvg(tr.dtH || [], tr.ppm || [], col, safeNum(pass?.durationHours, 2.0));
      return `
        <button type="button" class="tr-card${isSel ? ' active' : ''}" data-tr-bjd="${tr.bjd}" data-tr-sec="${tr.sector ?? ''}" title="Click to highlight BJD ${fmtNum(tr.bjd, 4)} on Panel C Oscilloscope">
          <div class="tr-card-head">
            <span style="color:${col};font-weight:700">E${tr.epoch ?? idx} ${isOdd ? 'ODD' : 'EVN'}</span>
            <span class="muted">S${tr.sector ?? '?'}</span>
          </div>
          <div class="tr-card-plot">${svg}</div>
          <div class="tr-card-foot">
            <span>${fmtPpm(tr.depthPpm)}ppm</span>
            <span class="muted">${tr.snr !== null && tr.snr !== undefined ? fmtNum(tr.snr, 1) + 'σ' : fmtNum(tr.bjd, 1)}</span>
          </div>
        </button>`;
    }).join('');

    this.galleryGridEl.querySelectorAll('button[data-tr-bjd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bjd = Number(btn.dataset.trBjd);
        const sec = btn.dataset.trSec ? Number(btn.dataset.trSec) : null;
        this.selectedTransitEpoch = bjd;
        this._lastGalleryKey = '';
        this.onSelectTransitEpoch(bjd, sec);
      });
    });
  }

  _renderHoldoutDetail(target, pass) {
    if (!this.holdoutDetailEl) return;
    const key = `${target?.ticId}|${pass?.pass ?? 0}`;
    if (key === this._lastHoldoutDetailKey) return;
    this._lastHoldoutDetailKey = key;

    const ho = target?.deepVet?.holdout;
    const orb = target?.deepVet?.orbitalFit;
    if (!ho) {
      this.holdoutDetailEl.innerHTML = `
        <div class="holdout-empty">
          <div class="pixel-font" style="color:${COLORS.muted};margin-bottom:4px">FIT-BLIND HOLDOUT NOT YET RUN</div>
          <div class="muted">Target ${escapeHtml(target?.label || '—')} is at cohort screening stage (${escapeHtml(target?.status || 'NULL')}). Jump to <b>TIC 62020444 (Task 06)</b> to inspect a full 6-sector fit-blind holdout + TPF deep vet.</div>
        </div>`;
      return;
    }

    const isPass = String(ho.status || '').toLowerCase() === 'pass';
    const sec = ho.holdoutSector ?? ho.sector ?? '?';
    const snr = safeNum(ho.holdoutSnr ?? ho.snr, null);
    const dep = safeNum(ho.holdoutDepPpm ?? ho.depPpm ?? ho.depthPpm, null);
    const err = safeNum(ho.holdoutErrPpm ?? ho.errPpm ?? ho.depthErrPpm, null);

    this.holdoutDetailEl.innerHTML = `
      <div class="holdout-detail-grid">
        <div class="hd-box">
          <div class="micro-title">1. LOCKED TRAINING MODEL</div>
          <div>P_train = <b>${fmtNum(ho.trainP, 6)} d</b></div>
          <div>T0_train = <b>${fmtNum(ho.trainT0, 4)}</b></div>
          <div>N_in(S${escapeHtml(sec)}) = <b>${ho.nIn ?? '—'} cadences</b></div>
        </div>
        <div class="hd-box ${isPass ? 'hd-pass' : 'hd-fail'}">
          <div class="micro-title">2. BLIND SECTOR S${escapeHtml(sec)} PREDICTION</div>
          <div>Measured Depth = <b>${fmtNum(dep, 1)} ± ${fmtNum(err, 1)} ppm</b></div>
          <div>Holdout SNR = <b style="color:${isPass ? COLORS.green : COLORS.red}">${fmtNum(snr, 2)}σ</b> (Pass ≥ 3.0σ)</div>
          <div>Verdict = <span class="ledger-status-tag ${isPass ? 'status-PROMISING' : 'status-FALSE_POSITIVE'}">${isPass ? 'HOLDOUT PASS' : 'HOLDOUT FAIL'}</span></div>
        </div>
        ${orb ? `
        <div class="hd-box" style="grid-column:1/-1">
          <div class="micro-title">3. ALL-SECTOR JOINT EPHEMERIS FIT</div>
          <div>P = <b>${fmtNum(orb.periodDays, 6)} ± ${fmtNum(orb.periodUncertaintyDays, 6)} d</b> · T0 = <b>${fmtNum(orb.epochBjdTdb, 4)}</b> · Depth = <b>${fmtNum(orb.depthPpm, 1)} ± ${fmtNum(orb.depthUncertaintyPpm, 1)} ppm</b></div>
        </div>` : ''}
      </div>`;
  }

  _renderPhaseFold(pass, stageIdx) {
    const res = setupHiDPICanvas(this.mainCanvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    if (stageIdx < STAGE_INDEX.BLS_SCAN || !pass) {
      ctx.fillStyle = COLORS.muted;
      ctx.font = '9px "JetBrains Mono", monospace';
      ctx.fillText('PHASE FOLD STANDBY…', 10, h * 0.5);
      return;
    }

    const pf = pass.phaseFold || {};
    const phArr = Array.isArray(pf.phase) ? pf.phase : [];
    const flArr = Array.isArray(pf.fluxPpm) ? pf.fluxPpm : [];
    const oddPh = Array.isArray(pf.oddPhase) ? pf.oddPhase : [];
    const oddPpm = Array.isArray(pf.oddPpm) ? pf.oddPpm : [];
    const evenPh = Array.isArray(pf.evenPhase) ? pf.evenPhase : [];
    const evenPpm = Array.isArray(pf.evenPpm) ? pf.evenPpm : [];

    const padL = 40;
    const padR = 8;
    const padT = 13;
    const padB = 16;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);

    let minPh = -0.1;
    let maxPh = 0.1;
    if (phArr.length >= 2) {
      minPh = Math.min(...phArr.map((v) => safeNum(v, -0.1)));
      maxPh = Math.max(...phArr.map((v) => safeNum(v, 0.1)));
      if (maxPh <= minPh) { minPh = -0.1; maxPh = 0.1; }
    }
    const mapX = (ph) => padL + ((ph - minPh) / (maxPh - minPh)) * plotW;

    const dep = Math.abs(safeNum(pass.depthPpm, 1000) || 1000);
    const allY = [...flArr, ...oddPpm, ...evenPpm].map((v) => safeNum(v, null)).filter((v) => v !== null);
    const yMinRaw = allY.length ? Math.min(-dep * 1.5, Math.min(...allY) * 1.15) : -dep * 1.6;
    const yMaxRaw = allY.length ? Math.max(dep * 0.68, Math.max(...allY) * 1.15) : dep * 0.7;
    const yMin = Math.min(yMinRaw, -250);
    const yMax = Math.max(yMaxRaw, 250);
    const mapY = (ppm) => padT + ((yMax - clamp(ppm, yMin, yMax)) / (yMax - yMin)) * plotH;

    // Subtle horizontal grid
    ctx.strokeStyle = COLORS.gridSoft;
    ctx.lineWidth = 0.7;
    for (const frac of [0, 0.5, 1]) {
      const gy = padT + frac * plotH;
      ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(w - padR, gy); ctx.stroke();
    }

    // Zero baseline
    ctx.strokeStyle = 'rgba(124, 139, 159, 0.42)';
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, mapY(0));
    ctx.lineTo(w - padR, mapY(0));
    ctx.stroke();
    ctx.setLineDash([]);

    const pDays = safeNum(pass.periodDays, null);
    const durH = safeNum(pass.durationHours, null);
    const halfDurPh = (pDays && durH) ? clamp((durH / 24 / pDays) * 0.5 / this.foldMult, 0.004, (maxPh - minPh) * 0.3) : 0.015;

    // OOT Shoulders shading (1.15 - 2.5x dur)
    const flatSt = String(pass.vetting?.flatness?.status || '').toLowerCase();
    const flatSig = Math.abs(safeNum(pass.vetting?.flatness?.sigma, 0) || 0);
    const shColor = flatSt === 'fail' ? 'rgba(239, 68, 68, 0.16)' : flatSig >= 5 ? 'rgba(245, 158, 11, 0.16)' : 'rgba(30, 39, 54, 0.38)';
    ctx.fillStyle = shColor;
    for (const sign of [-1, 1]) {
      const s0 = clamp(mapX(sign * halfDurPh * 1.15), padL, w - padR);
      const s1 = clamp(mapX(sign * halfDurPh * 2.5), padL, w - padR);
      ctx.fillRect(Math.min(s0, s1), padT, Math.abs(s1 - s0), plotH);
    }

    // Shaded T14 transit window + crisp -T14/2 & +T14/2 dashed ingress/egress lines!
    const tx0 = clamp(mapX(-halfDurPh), padL, w - padR);
    const tx1 = clamp(mapX(halfDurPh), padL, w - padR);
    ctx.fillStyle = 'rgba(34, 197, 94, 0.085)';
    ctx.fillRect(tx0, padT, Math.max(2, tx1 - tx0), plotH);

    ctx.save();
    ctx.setLineDash([2, 2]);
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.55)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(tx0, padT); ctx.lineTo(tx0, padT + plotH);
    ctx.moveTo(tx1, padT); ctx.lineTo(tx1, padT + plotH);
    ctx.stroke();
    ctx.restore();

    // Dual-pass glowing trapezoid transit model curve
    const boxDep = -Math.abs(safeNum(pass.depthPpm, 0) || 0);
    const ingPx = Math.min(6, (tx1 - tx0) * 0.18);
    const traceTrapezoid = () => {
      ctx.beginPath();
      ctx.moveTo(padL, mapY(0));
      ctx.lineTo(tx0, mapY(0));
      ctx.lineTo(tx0 + ingPx, mapY(boxDep));
      ctx.lineTo(tx1 - ingPx, mapY(boxDep));
      ctx.lineTo(tx1, mapY(0));
      ctx.lineTo(w - padR, mapY(0));
    };
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.28)';
    ctx.lineWidth = 3.6;
    traceTrapezoid();
    ctx.stroke();

    ctx.strokeStyle = COLORS.green;
    ctx.lineWidth = 1.4;
    traceTrapezoid();
    ctx.stroke();

    // Vertical depth bracket (-XXXX ppm) inside dip
    if (boxDep < -80 && tx1 - tx0 > 8) {
      const midX = (tx0 + tx1) * 0.5;
      const yTop = mapY(0);
      const yBot = mapY(boxDep);
      if (yBot - yTop > 10) {
        ctx.save();
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.88)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(midX, yTop + 1); ctx.lineTo(midX, yBot - 1);
        ctx.moveTo(midX - 3, yTop + 1); ctx.lineTo(midX + 3, yTop + 1);
        ctx.moveTo(midX - 3, yBot - 1); ctx.lineTo(midX + 3, yBot - 1);
        ctx.stroke();
        ctx.fillStyle = COLORS.green;
        ctx.font = '7.5px "JetBrains Mono", monospace';
        ctx.fillText(`-${Math.round(-boxDep)}ppm`, clamp(midX + 5, padL + 2, w - 58), (yTop + yBot) * 0.5 + 3);
        ctx.restore();
      }
    }

    const warpPh = (ph) => {
      if (this.foldMult === 1) return ph;
      const wPh = ph * this.foldMult;
      const span = maxPh - minPh;
      return minPh + (((wPh - minPh) % span) + span) % span;
    };

    const binErrPpm = clamp(
      safeNum(pass.depthErrPpm, null) !== null ? Number(pass.depthErrPpm) * 1.65 : dep * 0.16,
      35,
      Math.max(120, (yMax - yMin) * 0.11)
    );

    const drawBinnedWithErrors = (pList, yList, color, errColor) => {
      const len = Math.min(pList.length, yList.length);
      ctx.strokeStyle = errColor;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      for (let i = 0; i < len; i++) {
        const px = mapX(warpPh(safeNum(pList[i], 0)));
        const yv = safeNum(yList[i], 0);
        ctx.moveTo(px, mapY(yv + binErrPpm));
        ctx.lineTo(px, mapY(yv - binErrPpm));
      }
      ctx.stroke();

      ctx.fillStyle = color;
      for (let i = 0; i < len; i++) {
        const px = mapX(warpPh(safeNum(pList[i], 0)));
        const py = mapY(safeNum(yList[i], 0));
        ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
      }
    };

    if (oddPh.length > 0 && evenPh.length > 0) {
      drawBinnedWithErrors(oddPh, oddPpm, COLORS.cyan, 'rgba(56, 189, 248, 0.32)');
      drawBinnedWithErrors(evenPh, evenPpm, COLORS.amber, 'rgba(245, 158, 11, 0.32)');
    }

    if (phArr.length >= 2 && flArr.length === phArr.length && this.foldMult === 1) {
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.84)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let i = 0; i < phArr.length; i++) {
        const x = mapX(safeNum(phArr[i], 0));
        const y = mapY(safeNum(flArr[i], 0));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Interactive Hover Crosshair (φ, Δt hr, ppm)
    if (this._foldHoverPos && this._foldHoverPos.x >= padL && this._foldHoverPos.x <= w - padR && this._foldHoverPos.y >= padT && this._foldHoverPos.y <= padT + plotH) {
      const hPh = minPh + ((this._foldHoverPos.x - padL) / plotW) * (maxPh - minPh);
      let dispPh = hPh;
      let dispPpm = yMax - ((this._foldHoverPos.y - padT) / plotH) * (yMax - yMin);
      if (phArr.length >= 2 && flArr.length === phArr.length && this.foldMult === 1) {
        let bestI = 0;
        let bestD = 1e9;
        for (let i = 0; i < phArr.length; i++) {
          const d = Math.abs(safeNum(phArr[i], 0) - hPh);
          if (d < bestD) { bestD = d; bestI = i; }
        }
        dispPh = safeNum(phArr[bestI], hPh);
        dispPpm = safeNum(flArr[bestI], dispPpm);
      }
      const hx = mapX(dispPh);
      const hy = mapY(dispPpm);
      const dtHr = pDays ? dispPh * pDays * 24 : null;

      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
      ctx.setLineDash([2, 2]);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(hx, padT); ctx.lineTo(hx, padT + plotH);
      ctx.moveTo(padL, hy); ctx.lineTo(w - padR, hy);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = COLORS.cyan;
      ctx.fillRect(hx - 2.3, hy - 2.3, 4.6, 4.6);

      const hTxt = `φ ${dispPh >= 0 ? '+' : ''}${dispPh.toFixed(4)}${dtHr !== null ? ` (${dtHr >= 0 ? '+' : ''}${dtHr.toFixed(2)}h)` : ''} · ${Math.round(dispPpm)}ppm`;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      const tw = ctx.measureText(hTxt).width + 8;
      const bx = hx + tw + 8 < w - padR ? hx + 6 : Math.max(padL + 2, hx - tw - 6);
      const by = padT + 2;
      ctx.fillStyle = 'rgba(7, 9, 13, 0.94)';
      ctx.fillRect(bx, by, tw, 14);
      ctx.strokeStyle = COLORS.cyan;
      ctx.strokeRect(bx, by, tw, 14);
      ctx.fillStyle = COLORS.ink;
      ctx.fillText(hTxt, bx + 4, by + 9.5);
      ctx.restore();
    }

    // Top-right crisp "● ODD  ● EVEN" legend + optional refold note
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.amber;
    ctx.fillText('● EVEN', w - padR - 2, padT + 8);
    ctx.fillStyle = COLORS.cyan;
    ctx.fillText('● ODD', w - padR - 42, padT + 8);
    if (this.foldMult !== 1) {
      ctx.textAlign = 'left';
      ctx.fillStyle = COLORS.amber;
      ctx.fillText(`REFOLD ${this.foldMult}×P`, padL + 3, padT + 8);
    }

    // Y-axis ppm ticks & short tick marks
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'right';
    for (const [yv, lbl] of [[padT, `+${Math.round(yMax)}`], [mapY(0), '0'], [padT + plotH, `${Math.round(yMin)}`]]) {
      ctx.beginPath();
      ctx.moveTo(padL - 3, yv);
      ctx.lineTo(padL, yv);
      ctx.stroke();
      const ly = yv === padT ? yv + 6 : (yv === padT + plotH ? yv - 1 : yv + 2.5);
      ctx.fillText(lbl, padL - 5, ly);
    }

    // Clean Δt (hr) X-axis ticks (-3h, 0, +3h or scaled cleanly to window)
    ctx.textAlign = 'center';
    if (pDays && pDays > 0) {
      const maxAbsHr = Math.max(Math.abs(minPh), Math.abs(maxPh)) * pDays * 24;
      const stepHr = maxAbsHr > 16 ? 6 : (maxAbsHr > 7 ? 3 : (maxAbsHr > 3 ? 2 : 1));
      const candidates = [-stepHr, 0, stepHr];
      for (const hr of candidates) {
        const ph = hr / (pDays * 24);
        if (ph < minPh || ph > maxPh) continue;
        const x = mapX(ph);
        ctx.beginPath();
        ctx.moveTo(x, padT + plotH);
        ctx.lineTo(x, padT + plotH + 3);
        ctx.stroke();
        const lbl = hr === 0 ? '0h' : `${hr > 0 ? '+' : ''}${hr}h`;
        ctx.fillText(lbl, x, h - 3);
      }
    } else {
      ctx.fillText('φ = 0.0', mapX(0), h - 3);
    }
    ctx.textAlign = 'left';
  }

  _renderSecondaryInset(pass, stageIdx) {
    const res = setupHiDPICanvas(this.secCanvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const pf = pass?.phaseFold || {};
    const sPh = Array.isArray(pf.secPhase) ? pf.secPhase : [];
    const sPpm = Array.isArray(pf.secPpm) ? pf.secPpm : [];

    const midY = h * 0.54;
    const midX = w * 0.5;

    // Subtle ±3σ hatched guard bands above & below baseline
    const bandHalf = h * 0.16;
    ctx.save();
    ctx.fillStyle = 'rgba(245, 158, 11, 0.05)';
    ctx.fillRect(4, midY - bandHalf, w - 8, bandHalf * 2);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.14)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let x = -h; x < w + h; x += 7) {
      ctx.moveTo(clamp(x, 4, w - 4), midY - bandHalf);
      ctx.lineTo(clamp(x + bandHalf * 2, 4, w - 4), midY + bandHalf);
    }
    ctx.stroke();
    ctx.restore();

    // Zero baseline + crisp φ=0.50 centerline
    ctx.strokeStyle = 'rgba(124, 139, 159, 0.4)';
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(4, midY); ctx.lineTo(w - 4, midY);
    ctx.moveTo(midX, 12); ctx.lineTo(midX, h - 13);
    ctx.stroke();
    ctx.setLineDash([]);

    if (stageIdx < STAGE_INDEX.BLS_SCAN || !pass) return;

    const secVet = pass.vetting?.secondary || {};
    const secSig = safeNum(secVet.sigma, 0) || 0;
    const secSt = String(secVet.status || '').toLowerCase();
    const isSecFail = secSt === 'fail';
    const isWarn = !isSecFail && Math.abs(secSig) >= 5;
    const col = isSecFail ? COLORS.red : isWarn ? COLORS.amber : COLORS.cyan;

    if (sPh.length >= 2 && sPpm.length === sPh.length) {
      const minP = Math.min(...sPh);
      const maxP = Math.max(...sPh) > minP ? Math.max(...sPh) : minP + 0.1;
      const maxAbs = Math.max(400, ...sPpm.map((v) => Math.abs(safeNum(v, 0))));

      ctx.beginPath();
      for (let i = 0; i < sPh.length; i++) {
        const x = 6 + ((sPh[i] - minP) / (maxP - minP)) * (w - 12);
        const y = midY - (clamp(safeNum(sPpm[i], 0), -maxAbs, maxAbs) / maxAbs) * (h * 0.35);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.save();
      ctx.lineTo(w - 6, midY);
      ctx.lineTo(6, midY);
      ctx.closePath();
      ctx.fillStyle = isSecFail ? 'rgba(239, 68, 68, 0.18)' : isWarn ? 'rgba(245, 158, 11, 0.18)' : 'rgba(56, 189, 248, 0.16)';
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = col;
      ctx.lineWidth = 1.3;
      ctx.stroke();
    } else {
      const dir = secSig < 0 ? -1 : 1;
      const amp = clamp(Math.abs(secSig) / 15, 0.05, 0.9) * (h * 0.32) * dir;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(6, midY);
      ctx.lineTo(w * 0.34, midY);
      ctx.lineTo(w * 0.42, midY + amp);
      ctx.lineTo(w * 0.58, midY + amp);
      ctx.lineTo(w * 0.66, midY);
      ctx.lineTo(w - 6, midY);
      ctx.stroke();
    }

    // Clean NO SEC / SEC! micro-badge
    const badgeTxt = isSecFail ? `SEC! ${fmtNum(secSig, 1)}σ` : isWarn ? `WARN ${fmtNum(secSig, 1)}σ` : `NO SEC ${fmtNum(secSig, 1)}σ`;
    const badgeCol = isSecFail ? COLORS.red : isWarn ? COLORS.amber : COLORS.green;
    ctx.fillStyle = badgeCol;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText(badgeTxt, 4, h - 3);
  }

  _renderGateMatrix(target, pass, revealedGates) {
    if (!this.gateGridEl) return;
    const vet = pass?.vetting || {};

    const snr = safeNum(pass?.snr, null);
    const sde = safeNum(pass?.sde, null);
    const snrStatus = snr === null ? 'not-run' : (snr >= 8.0 && (sde ?? 0) >= 7.5 ? 'pass' : snr >= 7.0 && (sde ?? 0) >= 6.5 ? 'warn' : 'fail');

    const nTr = safeNum(pass?.nTransits, null);
    const mFrac = safeNum(pass?.maxSingleFrac, null);
    const domStatus = mFrac === null ? 'not-run' : ((nTr !== null && nTr < 3) || mFrac > 0.65 ? 'fail' : mFrac > 0.55 ? 'warn' : 'pass');

    const oe = vet.oddEven || {};
    const sec = vet.secondary || {};
    const flat = vet.flatness || {};
    const sap = vet.sap || {};
    const cen = vet.centroid || {};

    const secGe2 = safeNum(pass?.sectorsGe2, null);
    const nSecTotal = (target?.sectors || []).length || null;
    const multiStatus = secGe2 === null ? 'not-run' : (secGe2 >= 2 ? 'pass' : secGe2 === 1 ? 'warn' : 'fail');

    const secSigAbs = Math.abs(safeNum(sec.sigma, 0) || 0);
    const flatSigAbs = Math.abs(safeNum(flat.sigma, 0) || 0);
    const oeSigAbs = Math.abs(safeNum(oe.sigma, 0) || 0);
    const sapRat = safeNum(sap.ratio, null);
    const cenMpx = safeNum(cen.shiftPx, null) !== null ? Number(cen.shiftPx) * 1000 : null;

    const gates = [
      {
        name: 'SNR / SDE',
        status: snrStatus,
        metric: `${fmtNum(snr, 1)} / ${fmtNum(sde, 1)}`,
        barPct: snr !== null ? clamp((snr / 12) * 100, 5, 100) : 0,
        highSigma: false,
      },
      {
        name: 'ODD / EVEN',
        status: oe.status || 'not-run',
        metric: oe.sigma !== undefined && oe.sigma !== null ? `${fmtNum(oe.sigma, 2)}σ` : '—',
        barPct: oe.sigma !== undefined && oe.sigma !== null ? clamp((oeSigAbs / 4.0) * 100, 6, 100) : 0,
        highSigma: String(oe.status || '').toLowerCase() === 'pass' && oeSigAbs >= 5.0,
      },
      {
        name: 'SECONDARY',
        status: sec.status || 'not-run',
        metric: `${fmtNum(sec.sigma, 1, 'σ')} (${fmtNum(sec.ratio, 2, '×')})`,
        barPct: sec.sigma !== undefined && sec.sigma !== null ? clamp((secSigAbs / 5.0) * 100, 6, 100) : 0,
        highSigma: String(sec.status || '').toLowerCase() === 'pass' && secSigAbs >= 5.0,
      },
      {
        name: 'OOT FLAT',
        status: flat.status || 'not-run',
        metric: flat.sigma !== undefined && flat.sigma !== null ? `${fmtNum(flat.sigma, 1, 'σ')} (${fmtNum(flat.ratio, 2, '×')})` : 'N/R',
        barPct: flat.sigma !== undefined && flat.sigma !== null ? clamp((flatSigAbs / 5.0) * 100, 6, 100) : 0,
        highSigma: String(flat.status || '').toLowerCase() === 'pass' && flatSigAbs >= 5.0,
      },
      {
        name: 'SAP / PDC',
        status: sap.status || 'not-run',
        metric: sapRat !== null ? `${fmtNum(sapRat, 2)}×` : '—',
        barPct: sapRat !== null ? clamp((Math.abs(sapRat) / 1.5) * 100, 6, 100) : 0,
        highSigma: false,
      },
      {
        name: 'CENTROID',
        status: cen.status || 'not-run',
        metric: cenMpx !== null ? `${fmtNum(cenMpx, 2)}mpx · ${fmtNum(cen.sigma, 1)}σ` : '—',
        barPct: cenMpx !== null ? clamp((cenMpx / 4.0) * 100, 6, 100) : 0,
        highSigma: false,
      },
      {
        name: 'MULTI-SEC',
        status: multiStatus,
        metric: secGe2 !== null ? `${secGe2}${nSecTotal ? '/' + nSecTotal : ''} (≥2σ)` : '—',
        barPct: secGe2 !== null ? clamp((secGe2 / Math.max(2, nSecTotal || 3)) * 100, 8, 100) : 0,
        highSigma: false,
      },
      {
        name: 'DOMINANCE',
        status: domStatus,
        metric: `${nTr ?? '—'}tr · ${fmtNum(mFrac, 2)}`,
        barPct: mFrac !== null ? clamp(mFrac * 100, 6, 100) : 0,
        highSigma: false,
      },
    ];

    let html = '';
    gates.forEach((g, idx) => {
      const pending = idx >= revealedGates;
      const stLow = String(g.status || 'not-run').toLowerCase();
      const stLabel = pending ? '…' : String(g.status || 'N/R').toUpperCase().replace('NOT-RUN', 'N/R').slice(0, 6);
      const cls = `gate-cell${pending ? ' gate-pending' : ''}${!pending && g.highSigma ? ' high-sigma-warn' : ''}`;
      const ledCls = pending ? 'status-NULL' : statusCssClass(g.status);
      const barCol = pending ? COLORS.dim
        : (stLow === 'fail' ? COLORS.red
          : (g.highSigma || stLow === 'warn' || stLow === 'inconclusive' ? COLORS.amber
            : (stLow === 'pass' ? COLORS.green : COLORS.muted)));
      const barW = pending ? 0 : Math.round(g.barPct || 0);

      html += `
        <div class="${cls}" title="${escapeHtml(g.name)}: ${escapeHtml(g.metric)}${g.highSigma ? ' — HIGH-σ CAUTION (|σ| ≥ 5.0 despite passing ratio cap!)' : ''}">
          <div class="gate-top">
            <span class="gate-name">${escapeHtml(g.name)}</span>
            <span class="gate-led ${ledCls}">${escapeHtml(stLabel)}</span>
          </div>
          <div class="gate-metric">${pending ? '—' : escapeHtml(g.metric)}</div>
          ${!pending && g.highSigma ? '<div class="gate-warn-tag">⚠ HIGH-σ WARN</div>' : ''}
          <div class="gate-prog-track"><div class="gate-prog-fill" style="width:${barW}%;background:${barCol}"></div></div>
        </div>`;
    });
    this.gateGridEl.innerHTML = html;
  }

  _renderPhysicsFooter(target, pass, stageIdx) {
    const phys = pass?.vetting?.physical || {};
    const star = target?.star || {};

    if (this.durPillEl) {
      let durRatio = safeNum(phys.durRatio, null);
      if (durRatio === null && safeNum(pass?.durationHours, null) && safeNum(pass?.periodDays, null) && safeNum(star.radiusRsun, null)) {
        const r = Number(star.radiusRsun);
        const m = clamp(Math.pow(r, 1.05), 0.1, 1.5);
        const p = Number(pass.periodDays);
        const aRsun = Math.pow(Math.pow(p / 365.25, 2) * m, 1 / 3) * 215.032;
        const t14MaxH = (r * p * 24) / (Math.PI * Math.max(1, aRsun));
        durRatio = Number(pass.durationHours) / Math.max(0.05, t14MaxH);
      }
      const unphys = durRatio !== null && durRatio > 1.5;
      this.durPillEl.className = `phys-pill${unphys ? ' warn' : ''}`;
      this.durPillEl.textContent = durRatio !== null
        ? `T14/T14max: ${durRatio.toFixed(2)}×${unphys ? ' ⚠ UNPHYS' : ''}`
        : 'T14/T14max: —';
    }

    if (this.protPillEl) {
      let pOverProt = safeNum(phys.pOverProt, null);
      if (pOverProt === null) {
        const p = safeNum(pass?.periodDays, null);
        const rotP = safeNum(target?.rotationSpectrum?.peakPeriod, null)
          || safeNum((target?.sectors || []).find((s) => safeNum(s.rotP, null) !== null)?.rotP, null);
        if (p && rotP) pOverProt = p / rotP;
      }
      let warnTag = '';
      let isWarn = false;
      if (pOverProt !== null) {
        if (Math.abs(pOverProt - 1.0) <= 0.12) { warnTag = ' ⚠ ROT BEAT'; isWarn = true; }
        else if (Math.abs(pOverProt - 2.0) <= 0.15) { warnTag = ' ⚠ 2×ROT'; isWarn = true; }
        else if (Math.abs(pOverProt - 0.5) <= 0.08) { warnTag = ' ⚠ ½×ROT'; isWarn = true; }
      }
      this.protPillEl.className = `phys-pill${isWarn ? ' warn' : ''}`;
      this.protPillEl.textContent = pOverProt !== null
        ? `P/Prot: ${pOverProt.toFixed(2)}×${warnTag}`
        : 'P/Prot: QUIET';
    }

    // Upgraded Per-Sector Depth & SNR Bars with mean-depth reference line & rich tooltips
    if (this.perSecBarsEl) {
      const perSec = pass?.vetting?.perSector;
      if (!perSec || typeof perSec !== 'object' || stageIdx < STAGE_INDEX.VET_8GATE) {
        this.perSecBarsEl.innerHTML = '';
        return;
      }
      const entries = Object.entries(perSec).slice(0, 8);
      const hasPpm = entries.some(([, v]) => safeNum(v?.ppm, null) !== null);
      const vals = entries.map(([, v]) => safeNum(hasPpm ? v?.ppm : (v?.snr ?? v), 0) || 0);
      const maxVal = Math.max(hasPpm ? 300 : 4, ...vals.map((v) => Math.abs(v)));
      const meanVal = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
      const meanRefPx = clamp(Math.round((Math.max(0, meanVal) / maxVal) * 12), 2, 12);

      let barsHtml = `<div style="position:relative;display:flex;align-items:flex-end;gap:3px;height:18px" title="Per-sector consistency (dashed line = mean ${hasPpm ? Math.round(meanVal) + ' ppm' : meanVal.toFixed(1) + 'σ'})">`;
      barsHtml += `<span style="position:absolute;left:0;right:0;bottom:${meanRefPx + 7}px;border-top:1px dashed rgba(241,245,249,0.45);pointer-events:none"></span>`;

      entries.forEach(([secKey, val], idx) => {
        const sVal = safeNum(typeof val === 'object' ? val.snr : val, 0) || 0;
        const ppmVal = typeof val === 'object' ? safeNum(val.ppm, null) : null;
        const hPx = clamp(Math.round((Math.abs(vals[idx]) / maxVal) * 12), 2, 12);
        const cls = sVal >= 2.0 ? 'psec-bar pass' : sVal < 0 ? 'psec-bar neg' : 'psec-bar';
        const lbl = secKey.startsWith('S') ? secKey : `S${secKey}`;
        const tip = `${lbl}: ${ppmVal !== null ? Math.round(ppmVal) + ' ppm · ' : ''}SNR ${sVal.toFixed(2)}σ`;
        barsHtml += `<div class="psec-bar-wrap" title="${escapeHtml(tip)}"><div class="${cls}" style="height:${hPx}px"></div><span class="psec-lbl">${escapeHtml(lbl)}</span></div>`;
      });
      barsHtml += '</div>';
      this.perSecBarsEl.innerHTML = barsHtml;
    }
  }

  _renderHoldoutCard(target, stageIdx) {
    if (!this.holdoutCardEl) return;
    const ho = target?.deepVet?.holdout;
    if (!ho || stageIdx < STAGE_INDEX.VET_8GATE) {
      this.holdoutCardEl.classList.add('hidden');
      return;
    }
    const status = String(ho.status || 'fail').toLowerCase();
    const isPass = status === 'pass';
    const sec = ho.holdoutSector ?? ho.sector ?? '?';
    const snr = safeNum(ho.holdoutSnr ?? ho.snr, null);
    const dep = safeNum(ho.holdoutDepPpm ?? ho.depPpm ?? ho.depthPpm, null);
    const err = safeNum(ho.holdoutErrPpm ?? ho.errPpm ?? ho.depthErrPpm, null);
    const trainP = safeNum(ho.trainP, null);
    const trainLabel = Array.isArray(ho.trainSectors)
      ? ho.trainSectors.map((s) => `S${s}`).join(',')
      : (trainP !== null ? `P=${trainP.toFixed(4)}d` : 'LOCKED TRAIN');

    this.holdoutCardEl.className = `holdout-card ${isPass ? 'holdout-pass' : 'holdout-fail'}`;
    this.holdoutCardEl.innerHTML = `
      <div>
        <strong style="color:${isPass ? COLORS.green : COLORS.red}">🔒 FIT-BLIND HOLDOUT (S${escapeHtml(sec)})</strong>
        <span class="muted"> · LOCK [${escapeHtml(trainLabel)}] → PREDICT S${escapeHtml(sec)}</span>
      </div>
      <div>
        <span>DEP ${dep !== null ? fmtNum(dep, 1) : '—'}${err !== null ? '±' + fmtNum(err, 1) : ''} ppm · SNR <b>${fmtNum(snr, 2)}σ</b></span>
        <span class="ledger-status-tag ${isPass ? 'status-PROMISING' : 'status-FALSE_POSITIVE'}" style="margin-left:5px">${isPass ? 'PASS' : 'FAIL'}</span>
      </div>`;
  }
}

function buildMiniTransitSvg(dtH, ppm, color, durH) {
  const W = 90;
  const H = 30;
  if (!dtH.length || dtH.length !== ppm.length) {
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="28"><line x1="0" y1="15" x2="${W}" y2="15" stroke="#1E2736" stroke-dasharray="2 2"/></svg>`;
  }
  const minX = Math.min(...dtH);
  const maxX = Math.max(...dtH) > minX ? Math.max(...dtH) : minX + 1;
  const maxAbs = Math.max(500, ...ppm.map((v) => Math.abs(v)));
  const y0 = H * 0.42;
  const halfD = durH * 0.5;
  const bx0 = clamp(((-halfD - minX) / (maxX - minX)) * W, 0, W);
  const bx1 = clamp(((halfD - minX) / (maxX - minX)) * W, 0, W);

  const pts = dtH.map((t, i) => {
    const x = ((t - minX) / (maxX - minX)) * W;
    const y = clamp(y0 - (ppm[i] / maxAbs) * (H * 0.46), 2, H - 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="28" preserveAspectRatio="none">
    <rect x="${bx0.toFixed(1)}" y="0" width="${Math.max(2, bx1 - bx0).toFixed(1)}" height="${H}" fill="rgba(34,197,94,0.12)" />
    <line x1="${bx0.toFixed(1)}" y1="0" x2="${bx0.toFixed(1)}" y2="${H}" stroke="rgba(34,197,94,0.32)" stroke-width="0.6" />
    <line x1="${bx1.toFixed(1)}" y1="0" x2="${bx1.toFixed(1)}" y2="${H}" stroke="rgba(34,197,94,0.32)" stroke-width="0.6" />
    <line x1="0" y1="${y0}" x2="${W}" y2="${y0}" stroke="#1E2736" stroke-dasharray="2 2" stroke-width="0.7" />
    <polyline fill="none" stroke="${color}" stroke-opacity="0.28" stroke-width="2.6" points="${pts}" />
    <polyline fill="none" stroke="${color}" stroke-width="1.2" points="${pts}" />
  </svg>`;
}
