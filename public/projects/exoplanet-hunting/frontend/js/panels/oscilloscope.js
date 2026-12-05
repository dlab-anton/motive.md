// ============================================================================
// Exoplanet.md — Panel C: NASA Mission-Control Light Curve Oscilloscope & Micros
// Calibrated Palette, Compact 22% Layout, Zoom (1x-12x), Pan, Hover & LS Rot
// ============================================================================

import {
  COLORS,
  QUALITY_BITS,
  STAGE_INDEX,
  clamp,
  copyToClipboard,
  escapeHtml,
  fmtInt,
  fmtNum,
  getBestPass,
  safeNum,
  setupHiDPICanvas,
} from '../constants.js';

export class OscilloscopePanel {
  constructor(onSelectSector) {
    this.canvas = document.getElementById('canvas-oscilloscope');
    this.rotCanvas = document.getElementById('canvas-rotpw');
    this.hduSummaryEl = document.getElementById('fits-hdu-summary');
    this.shaBtn = document.getElementById('btn-sha-lock');
    this.sectorStripEl = document.getElementById('lc-sector-strip');
    this.flareBadgeEl = document.getElementById('lc-flare-badge');
    this.detrendDiffBadgeEl = document.getElementById('lc-detrend-diff-badge');
    this.wipeLabelEl = document.getElementById('lc-wipe-label');
    this.funnelSummaryEl = document.getElementById('funnel-summary');
    this.funnelBarEl = document.getElementById('funnel-bar');
    this.funnelLegendEl = document.getElementById('funnel-legend');
    this.qualitySummaryEl = document.getElementById('quality-summary');
    this.qualityBankEl = document.getElementById('quality-led-bank');
    this.rotBadgeEl = document.getElementById('rotpw-badge');
    this.togglesEl = document.getElementById('lc-layer-toggles');

    this.onSelectSector = onSelectSector || (() => {});
    this.layers = {
      rawPdc: false,
      detPdc: true,
      sap: false,
      edgeTrim: true,
      flares: true,
      transits: true,
    };

    this._currentShaPayload = '';
    this._lastStaticKey = '';
    this.highlightEpochBjd = null;
    this._lastTargetId = null;
    this._lastSectorKey = '';

    this.viewStart = 0;
    this.viewEnd = 1;
    this._dragging = false;
    this._dragStartX = 0;
    this._dragOrigStart = 0;
    this._dragOrigEnd = 1;
    this._hoverPos = null;
    this._rotHoverPos = null;
    this._plotGeom = { padL: 44, padR: 8, padT: 9, padB: 15, plotW: 100, plotH: 60 };

    this._bindEvents();
  }

  setHighlightEpoch(bjd) {
    this.highlightEpochBjd = safeNum(bjd, null);
  }

  resetZoom() {
    this.viewStart = 0;
    this.viewEnd = 1;
  }

  _bindEvents() {
    if (this.togglesEl) {
      this.togglesEl.querySelectorAll('button[data-layer]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.layer;
          if (!key) return;
          this.layers[key] = !this.layers[key];
          btn.classList.toggle('active', this.layers[key]);
        });
      });
    }

    if (this.shaBtn) {
      this.shaBtn.addEventListener('click', async () => {
        if (!this._currentShaPayload) return;
        const ok = await copyToClipboard(this._currentShaPayload);
        if (ok) {
          const prev = this.shaBtn.textContent;
          this.shaBtn.textContent = 'COPIED ✓';
          this.shaBtn.classList.add('flash');
          setTimeout(() => {
            this.shaBtn.textContent = prev;
            this.shaBtn.classList.remove('flash');
          }, 900);
        }
      });
    }

    if (this.canvas) {
      this.canvas.addEventListener('pointermove', (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        this._hoverPos = { x: mx, y: my };

        if (this._dragging) {
          const span = this._dragOrigEnd - this._dragOrigStart;
          const dxPx = mx - this._dragStartX;
          const dFrac = -(dxPx / Math.max(20, this._plotGeom.plotW)) * span;
          let ns = this._dragOrigStart + dFrac;
          let ne = this._dragOrigEnd + dFrac;
          if (ns < 0) { ne -= ns; ns = 0; }
          if (ne > 1) { ns -= (ne - 1); ne = 1; }
          this.viewStart = clamp(ns, 0, 1);
          this.viewEnd = clamp(ne, 0, 1);
        }
      });

      this.canvas.addEventListener('pointerdown', (e) => {
        if (this.viewEnd - this.viewStart >= 0.999) return;
        const rect = this.canvas.getBoundingClientRect();
        this._dragging = true;
        this._dragStartX = e.clientX - rect.left;
        this._dragOrigStart = this.viewStart;
        this._dragOrigEnd = this.viewEnd;
        this.canvas.style.cursor = 'grabbing';
        this.canvas.setPointerCapture?.(e.pointerId);
      });

      const endDrag = () => {
        this._dragging = false;
        if (this.canvas) this.canvas.style.cursor = (this.viewEnd - this.viewStart < 0.999) ? 'grab' : 'crosshair';
      };
      this.canvas.addEventListener('pointerup', endDrag);
      this.canvas.addEventListener('pointercancel', endDrag);
      this.canvas.addEventListener('pointerleave', () => {
        this._hoverPos = null;
        this._dragging = false;
      });

      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const { padL, plotW } = this._plotGeom;
        const relX = clamp((mx - padL) / Math.max(10, plotW), 0, 1);
        const curSpan = this.viewEnd - this.viewStart;
        const anchor = this.viewStart + relX * curSpan;
        const zoomFactor = e.deltaY > 0 ? 1.25 : 0.78;
        const newSpan = clamp(curSpan * zoomFactor, 1 / 12, 1.0);
        let ns = anchor - relX * newSpan;
        let ne = ns + newSpan;
        if (ns < 0) { ne -= ns; ns = 0; }
        if (ne > 1) { ns -= (ne - 1); ne = 1; }
        this.viewStart = clamp(ns, 0, 1);
        this.viewEnd = clamp(ne, 0, 1);
        this.canvas.style.cursor = newSpan < 0.999 ? 'grab' : 'crosshair';
      }, { passive: false });

      this.canvas.addEventListener('dblclick', () => {
        this.resetZoom();
        this.canvas.style.cursor = 'crosshair';
      });
      this.canvas.style.cursor = 'crosshair';
    }

    if (this.rotCanvas) {
      this.rotCanvas.style.cursor = 'crosshair';
      this.rotCanvas.addEventListener('pointermove', (e) => {
        const rect = this.rotCanvas.getBoundingClientRect();
        this._rotHoverPos = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      });
      this.rotCanvas.addEventListener('pointerleave', () => {
        this._rotHoverPos = null;
      });
    }
  }

  toggleSapLayer() {
    this.layers.sap = !this.layers.sap;
    const btn = this.togglesEl?.querySelector('button[data-layer="sap"]');
    if (btn) btn.classList.toggle('active', this.layers.sap);
  }

  render(snapshot, activeSectorIdx, selectedPassIdx) {
    const target = snapshot?.target;
    const secKey = `${target?.ticId || ''}|${activeSectorIdx}`;
    if (target?.ticId !== this._lastTargetId) {
      this._lastTargetId = target?.ticId || null;
      this.highlightEpochBjd = null;
      this.resetZoom();
    } else if (secKey !== this._lastSectorKey) {
      this.resetZoom();
    }
    this._lastSectorKey = secKey;

    const stageIdx = snapshot?.stageIdx ?? 11;
    const stageProgress = snapshot?.stageProgress ?? 1;
    const sectors = Array.isArray(target?.sectors) ? target.sectors : [];
    const sec = sectors[activeSectorIdx] || sectors[0] || null;
    const pass = getBestPass(target, selectedPassIdx);

    const sapFail = String(pass?.vetting?.sap?.status || '').toLowerCase() === 'fail';
    const sapBtn = this.togglesEl?.querySelector('button[data-layer="sap"]');
    if (sapBtn) sapBtn.classList.toggle('warn-active', sapFail);

    if (this.detrendDiffBadgeEl) {
      const hasDv = Boolean(target?.deepVet);
      this.detrendDiffBadgeEl.classList.toggle('hidden', !hasDv);
      if (hasDv) this.detrendDiffBadgeEl.textContent = 'DEEP-VET (1.0d MED)';
    }

    const staticKey = `${target?.ticId}|${activeSectorIdx}|${stageIdx}|${sectors.length}`;
    if (staticKey !== this._lastStaticKey) {
      this._lastStaticKey = staticKey;
      this._renderHduHeader(target, sec, stageIdx);
      this._renderSectorStrip(sectors, activeSectorIdx);
      this._renderFunnel(sec, stageIdx);
      this._renderQualityBank(sec, stageIdx);
    }

    if (this.shaBtn) {
      this.shaBtn.classList.toggle('flash', stageIdx === STAGE_INDEX.FITS_HASH && stageProgress < 0.6);
    }

    this._renderOscilloscope(target, sec, pass, stageIdx, stageProgress, sapFail);
    this._renderRotSpectrum(target, sec, stageIdx);
  }

  _renderHduHeader(target, sec, stageIdx) {
    if (!this.hduSummaryEl || !this.shaBtn) return;
    if (!sec) {
      this.hduSummaryEl.textContent = 'HDU: NO SECTOR FITS LOADED';
      this.shaBtn.textContent = 'SHA: —';
      this._currentShaPayload = '';
      return;
    }

    const star = target?.star || {};
    const crowdsap = safeNum(sec.crowdsap ?? star.crowdsap, null);
    const flfrc = safeNum(sec.flfrcsap ?? star.flfrcsap, null);
    const crowdWarn = crowdsap !== null && crowdsap < 0.85;
    const expStr = sec.exposureDays ? `${fmtNum(sec.exposureDays, 1)}d` : '—';
    const rotStr = safeNum(sec.rotP, null) !== null ? ` · rotP ${fmtNum(sec.rotP, 3)}d` : '';

    this.hduSummaryEl.innerHTML =
      `SEC <b>${escapeHtml(sec.sector)}</b> · CAM ${escapeHtml(sec.camera ?? '—')} CCD ${escapeHtml(sec.ccd ?? '—')} · ` +
      `TDB (BJDREF 2457000 ✓) · EXP ${escapeHtml(expStr)} · ` +
      `<span style="color:${crowdWarn ? COLORS.amber : COLORS.inkSec}" title="${crowdWarn ? 'Crowded aperture — depth diluted' : 'Aperture crowding fraction'}">CROWDSAP ${fmtNum(crowdsap, 3)}${crowdWarn ? ' ⚠' : ''}</span> · ` +
      `FLFRCSAP ${fmtNum(flfrc, 3)}${escapeHtml(rotStr)}`;

    if (sec.sha256) {
      const shortSha = `${sec.sha256.slice(0, 8)}…${sec.sha256.slice(-6)}`;
      this.shaBtn.textContent = stageIdx >= STAGE_INDEX.FITS_HASH ? `🔒 ${shortSha}` : `HASHING…`;
      this._currentShaPayload = `SHA256: ${sec.sha256}\nURI: ${sec.uri || 'N/A'}`;
    } else {
      this.shaBtn.textContent = 'SHA: N/A';
      this._currentShaPayload = sec.uri || '';
    }
  }

  _renderSectorStrip(sectors, activeSectorIdx) {
    if (!this.sectorStripEl) return;
    if (!sectors.length) {
      this.sectorStripEl.innerHTML = '<span class="muted">NO SECTORS</span>';
      return;
    }
    let html = '';
    sectors.forEach((s, idx) => {
      const exp = safeNum(s.exposureDays, 25);
      const isExt = exp > 35;
      const cls = `sec-chip${idx === activeSectorIdx ? ' active' : ''}${isExt ? ' ext-sector' : ''}`;
      const minW = isExt ? ' style="min-width:52px;text-align:center"' : '';
      html += `<button type="button" class="${cls}" data-sidx="${idx}"${minW}>S${s.sector}${isExt ? ' 2×' : ''}</button>`;
    });
    this.sectorStripEl.innerHTML = html;
    this.sectorStripEl.querySelectorAll('button[data-sidx]').forEach((b) => {
      b.addEventListener('click', () => this.onSelectSector(Number(b.dataset.sidx)));
    });
  }

  _renderFunnel(sec, stageIdx) {
    if (!this.funnelBarEl || !this.funnelSummaryEl || !this.funnelLegendEl) return;
    const f = sec?.funnel;
    if (!f || !safeNum(f.raw, 0)) {
      this.funnelSummaryEl.textContent = 'NO FUNNEL DATA';
      this.funnelBarEl.innerHTML = '';
      this.funnelLegendEl.textContent = '—';
      return;
    }

    const raw = Math.max(1, safeNum(f.raw, 1));
    const fin = clamp(safeNum(f.finitePos, raw), 0, raw);
    const q0 = clamp(safeNum(f.qualityZero, fin), 0, fin);
    const edge = clamp(safeNum(f.edgeTrimmed, q0), 0, q0);
    const finalCad = clamp(safeNum(f.flareClipped, edge), 0, edge);

    const curVal = stageIdx < STAGE_INDEX.QUALITY ? fin
      : stageIdx === STAGE_INDEX.QUALITY ? q0
      : stageIdx === STAGE_INDEX.EDGE_TRIM ? edge
      : finalCad;

    const pct = (curVal / raw) * 100;
    const lowWarn = finalCad < 200;
    this.funnelSummaryEl.textContent = lowWarn
      ? `DROPPED (<200 CAD)`
      : `${fmtInt(curVal)} / ${fmtInt(raw)} (${pct.toFixed(1)}%)`;
    this.funnelSummaryEl.style.color = lowWarn ? COLORS.red : COLORS.green;

    const dropFlare = Math.max(0, edge - finalCad);
    const dropEdge = Math.max(0, q0 - edge);
    const dropQ = Math.max(0, fin - q0);
    const dropFin = Math.max(0, raw - fin);

    const segFinal = (finalCad / raw) * 100;
    const segFlare = (dropFlare / raw) * 100;
    const segEdge = (dropEdge / raw) * 100;
    const segQ = (dropQ / raw) * 100;
    const segFin = (dropFin / raw) * 100;

    this.funnelBarEl.innerHTML =
      `<div class="funnel-seg" style="width:${segFinal}%;background:${lowWarn ? COLORS.red : COLORS.green}" title="KEPT CLEAN CADENCES: ${fmtInt(finalCad)} / ${fmtInt(raw)} (${segFinal.toFixed(1)}%)"></div>` +
      `<div class="funnel-seg" style="width:${segFlare}%;background:${COLORS.amber}" title="FLARE CLIPPED (>4.5σ): ${fmtInt(dropFlare)} (${segFlare.toFixed(2)}%)"></div>` +
      `<div class="funnel-seg" style="width:${segEdge}%;background:rgba(245, 158, 11, 0.45)" title="0.35d ORBIT-EDGE TRIMMED: ${fmtInt(dropEdge)} (${segEdge.toFixed(1)}%)"></div>` +
      `<div class="funnel-seg" style="width:${segQ}%;background:${COLORS.red}" title="QUALITY!=0 FLAGGED: ${fmtInt(dropQ)} (${segQ.toFixed(1)}%)"></div>` +
      `<div class="funnel-seg" style="width:${segFin}%;background:${COLORS.dim}" title="NaN / NON-POSITIVE: ${fmtInt(dropFin)} (${segFin.toFixed(1)}%)"></div>`;

    this.funnelLegendEl.textContent = `RAW ${fmtInt(raw)} → Q0 ${fmtInt(q0)} → EDGE ${fmtInt(edge)} → KEPT ${fmtInt(finalCad)}`;
  }

  _renderQualityBank(sec, stageIdx) {
    if (!this.qualityBankEl || !this.qualitySummaryEl) return;
    const qBits = sec?.qualityBits || {};
    const raw = Math.max(1, safeNum(sec?.funnel?.raw, 15000));
    let activeBits = 0;
    let totalDropped = 0;

    let html = '';
    for (const def of QUALITY_BITS) {
      const cnt = safeNum(qBits[def.bit], 0) || 0;
      const frac = cnt / raw;
      const pctStr = (frac * 100).toFixed(2);
      const revealed = stageIdx >= STAGE_INDEX.QUALITY;
      let cls = 'q-led';
      if (revealed && cnt > 0) {
        activeBits += 1;
        totalDropped += cnt;
        cls += frac > 0.15 ? ' active-red' : ' active-amber';
      }
      const title = `${def.bit} (mask ${def.mask}) · ${def.name}: ${fmtInt(cnt)} / ${fmtInt(raw)} cadences (${pctStr}%)`;
      html += `<div class="${cls}" title="${escapeHtml(title)}">${def.bit.slice(1)}</div>`;
    }

    this.qualityBankEl.innerHTML = html;
    const dropPct = ((totalDropped / raw) * 100).toFixed(1);
    this.qualitySummaryEl.textContent = stageIdx < STAGE_INDEX.QUALITY
      ? 'SCANNING…'
      : activeBits > 0 ? `${activeBits} BITS · ${fmtInt(totalDropped)} (${dropPct}%)` : 'ALL BITS CLEAR';
    this.qualitySummaryEl.style.color = activeBits > 0 ? COLORS.amber : COLORS.green;
  }

  _renderOscilloscope(target, sec, pass, stageIdx, stageProgress, sapFail) {
    const res = setupHiDPICanvas(this.canvas);
    if (!res) return;
    const { ctx, w, h } = res;

    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const lc = sec?.lightcurve;
    const tArr = Array.isArray(lc?.t) ? lc.t : [];
    const detArr = Array.isArray(lc?.detPdc) ? lc.detPdc : [];
    const rawArr = Array.isArray(lc?.rawPdc) ? lc.rawPdc : [];
    const sapArr = Array.isArray(lc?.sap) ? lc.sap : [];

    if (stageIdx === STAGE_INDEX.MAST_DL) {
      this._drawDownloadOverlay(ctx, w, h, sec, stageProgress);
      return;
    }

    if (tArr.length < 2) {
      ctx.fillStyle = COLORS.muted;
      ctx.font = '9.5px "JetBrains Mono", monospace';
      ctx.fillText('AWAITING LIGHT CURVE TELEMETRY…', 14, h * 0.5);
      return;
    }

    // Compact geometry tuned for the sleek 22% oscilloscope strip
    const padL = 44;
    const padR = 8;
    const padT = 9;
    const padB = 15;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);
    this._plotGeom = { padL, padR, padT, padB, plotW, plotH };

    const fullMin = safeNum(tArr[0], 0);
    const fullMax = safeNum(tArr[tArr.length - 1], fullMin + 1) > fullMin ? safeNum(tArr[tArr.length - 1], fullMin + 1) : fullMin + 1;
    const fullSpan = fullMax - fullMin;
    const tMin = fullMin + this.viewStart * fullSpan;
    const tMax = fullMin + Math.max(this.viewStart + 0.01, this.viewEnd) * fullSpan;
    const zoomLevel = 1 / Math.max(0.01, this.viewEnd - this.viewStart);
    const mapX = (tv) => padL + ((tv - tMin) / (tMax - tMin)) * plotW;

    const isWiping = stageIdx === STAGE_INDEX.DETREND;
    const wipeFrac = stageIdx < STAGE_INDEX.DETREND ? 0 : (isWiping ? clamp(stageProgress, 0, 1) : 1);
    if (this.wipeLabelEl) {
      this.wipeLabelEl.classList.toggle('hidden', !isWiping);
    }

    const activeSeries = detArr.length === tArr.length ? detArr : rawArr;
    const visPpm = [];
    for (let i = 0; i < activeSeries.length; i++) {
      const tv = safeNum(tArr[i], null);
      if (tv === null || tv < tMin || tv > tMax) continue;
      const v = safeNum(activeSeries[i], null);
      if (v !== null) visPpm.push((v - 1.0) * 1e6);
    }
    if (visPpm.length < 4) {
      for (let i = 0; i < activeSeries.length; i++) {
        const v = safeNum(activeSeries[i], null);
        if (v !== null) visPpm.push((v - 1.0) * 1e6);
      }
    }
    visPpm.sort((a, b) => a - b);
    const p02 = visPpm[Math.floor(visPpm.length * 0.02)] ?? -2000;
    const p98 = visPpm[Math.floor(visPpm.length * 0.98)] ?? 2000;
    const med = visPpm[Math.floor(visPpm.length * 0.5)] ?? 0;
    const absDev = visPpm.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
    const sigmaPpm = (absDev[Math.floor(absDev.length * 0.5)] ?? 350) * 1.4826;

    const halfSpan = clamp(Math.max(Math.abs(p02), Math.abs(p98), sigmaPpm * 3.5) * 1.28, 600, 45000);
    const yMinPpm = -halfSpan;
    const yMaxPpm = halfSpan;
    const mapY = (ppm) => padT + ((yMaxPpm - clamp(ppm, yMinPpm, yMaxPpm)) / (yMaxPpm - yMinPpm)) * plotH;

    // Calibrated NASA gridlines (horizontal + vertical)
    ctx.strokeStyle = 'rgba(30, 39, 54, 0.72)';
    ctx.lineWidth = 0.75;
    for (const frac of [0, 0.5, 1]) {
      const gy = padT + frac * plotH;
      ctx.beginPath();
      ctx.moveTo(padL, gy);
      ctx.lineTo(w - padR, gy);
      ctx.stroke();
    }
    const nVTicks = 4;
    for (let i = 1; i < nVTicks; i++) {
      const vx = padL + (i / nVTicks) * plotW;
      ctx.beginPath();
      ctx.moveTo(vx, padT);
      ctx.lineTo(vx, padT + plotH);
      ctx.stroke();
    }

    // Translucent ±1σ OOT baseline noise band
    const ySigHi = mapY(sigmaPpm);
    const ySigLo = mapY(-sigmaPpm);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
    ctx.fillRect(padL, ySigHi, plotW, Math.max(2, ySigLo - ySigHi));

    // Zero-ppm dashed centerline
    ctx.strokeStyle = 'rgba(124, 139, 159, 0.45)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, mapY(0));
    ctx.lineTo(w - padR, mapY(0));
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    // Shaded 0.35d orbit-gap edge-trim curtains
    const trimWins = Array.isArray(lc.trimWindows) ? lc.trimWindows : [];
    if (this.layers.edgeTrim && stageIdx >= STAGE_INDEX.EDGE_TRIM && trimWins.length > 0) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.48)';
      ctx.lineWidth = 0.8;
      for (const win of trimWins) {
        if (!Array.isArray(win) || win.length < 2) continue;
        if (win[1] < tMin || win[0] > tMax) continue;
        const x0 = mapX(win[0]);
        const x1 = mapX(win[1]);
        const rw = Math.max(2, x1 - x0);
        ctx.fillRect(x0, padT, rw, plotH);
        ctx.strokeRect(x0, padT, rw, plotH);
      }
    }

    // Transit epoch translucent bands + bottom needles
    const pDays = safeNum(pass?.periodDays, null);
    const t0Bjd = safeNum(pass?.epochBjdTdb, null);
    const durD = (safeNum(pass?.durationHours, 2.0) || 2.0) / 24;
    const t0Ref = safeNum(lc.t0Ref, 0);
    if (this.layers.transits && stageIdx >= STAGE_INDEX.BLS_SCAN && pDays && pDays > 0 && t0Bjd !== null) {
      const t0Local = t0Bjd - t0Ref;
      const kStart = Math.floor((tMin - t0Local) / pDays) - 1;
      const kEnd = Math.ceil((tMax - t0Local) / pDays) + 1;
      for (let k = kStart; k <= kEnd; k++) {
        const tk = t0Local + k * pDays;
        if (tk + durD < tMin || tk - durD > tMax) continue;
        const bx0 = mapX(tk - durD * 0.5);
        const bx1 = mapX(tk + durD * 0.5);
        const tx = mapX(tk);
        ctx.fillStyle = 'rgba(34, 197, 94, 0.09)';
        ctx.fillRect(bx0, padT, Math.max(2, bx1 - bx0), plotH);
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tx, padT + plotH - 7);
        ctx.lineTo(tx, padT + plotH);
        ctx.stroke();
      }
    }

    // Flare vertical hairlines + top-rail triangles
    const flareT = Array.isArray(lc.flareT) ? lc.flareT : [];
    if (this.flareBadgeEl) {
      this.flareBadgeEl.classList.toggle('hidden', flareT.length === 0);
      this.flareBadgeEl.textContent = `▲ FLARES: ${flareT.length}`;
    }
    if (this.layers.flares && flareT.length > 0 && stageIdx >= STAGE_INDEX.EDGE_TRIM) {
      for (const ft of flareT) {
        if (ft < tMin || ft > tMax) continue;
        const fx = mapX(ft);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.24)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(fx, padT);
        ctx.lineTo(fx, padT + plotH);
        ctx.stroke();

        ctx.fillStyle = COLORS.amber;
        ctx.beginPath();
        ctx.moveTo(fx, padT + 1);
        ctx.lineTo(fx - 2.8, padT + 6);
        ctx.lineTo(fx + 2.8, padT + 6);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Highlighted individual transit epoch (from Panel E Transit Gallery click)
    if (this.highlightEpochBjd !== null) {
      const hlLocal = this.highlightEpochBjd - t0Ref;
      if (hlLocal >= tMin - 0.1 && hlLocal <= tMax + 0.1) {
        const hx = mapX(hlLocal);
        ctx.fillStyle = 'rgba(34, 197, 94, 0.18)';
        ctx.fillRect(hx - 6, padT, 12, plotH);
        ctx.strokeStyle = COLORS.green;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(hx, padT);
        ctx.lineTo(hx, padT + plotH);
        ctx.stroke();
        ctx.fillStyle = COLORS.green;
        ctx.font = '7.5px "JetBrains Mono", monospace';
        ctx.fillText(`▼ BJD ${this.highlightEpochBjd.toFixed(3)}`, clamp(hx - 34, padL + 2, w - 92), padT + 8);
      }
    }

    const wipeX = padL + wipeFrac * plotW;

    // RAW PDC
    if (rawArr.length === tArr.length && (this.layers.rawPdc || wipeFrac < 1)) {
      ctx.save();
      if (!this.layers.rawPdc && wipeFrac < 1) {
        ctx.beginPath();
        ctx.rect(wipeX, padT, w - padR - wipeX, plotH);
        ctx.clip();
      }
      this._strokeFluxSeries(ctx, tArr, rawArr, tMin, tMax, mapX, mapY, 'rgba(241, 245, 249, 0.42)', 1.0);
      ctx.restore();
    }

    // SAP overlay
    if (sapArr.length === tArr.length && (this.layers.sap || sapFail)) {
      ctx.save();
      ctx.setLineDash([3, 2]);
      this._strokeFluxSeries(ctx, tArr, sapArr, tMin, tMax, mapX, mapY, sapFail ? COLORS.amber : 'rgba(56, 189, 248, 0.72)', 1.1);
      ctx.restore();
    }

    // DETRENDED PDC with calibrated NASA dual-pass phosphor glow
    if (detArr.length === tArr.length && this.layers.detPdc && wipeFrac > 0) {
      ctx.save();
      if (wipeFrac < 1) {
        ctx.beginPath();
        ctx.rect(padL, padT, wipeX - padL, plotH);
        ctx.clip();
      }
      this._strokeFluxSeries(ctx, tArr, detArr, tMin, tMax, mapX, mapY, 'rgba(56, 189, 248, 0.24)', 3.2);
      this._strokeFluxSeries(ctx, tArr, detArr, tMin, tMax, mapX, mapY, COLORS.cyan, 1.2);
      ctx.restore();
    }

    // Animated Detrending Wipe scanline
    if (isWiping && wipeFrac > 0 && wipeFrac < 1) {
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.34)';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(wipeX, padT);
      ctx.lineTo(wipeX, padT + plotH);
      ctx.stroke();

      ctx.strokeStyle = COLORS.green;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(wipeX, padT);
      ctx.lineTo(wipeX, padT + plotH);
      ctx.stroke();
    }

    ctx.restore();

    // Interactive Hover Crosshair + Live Readout
    if (this._hoverPos && this._hoverPos.x >= padL && this._hoverPos.x <= w - padR && this._hoverPos.y >= padT && this._hoverPos.y <= padT + plotH) {
      const hoverT = tMin + ((this._hoverPos.x - padL) / plotW) * (tMax - tMin);
      const nearestIdx = findNearestTimeIdx(tArr, hoverT);
      const ptT = safeNum(tArr[nearestIdx], hoverT);
      const ptF = safeNum(activeSeries[nearestIdx], 1.0);
      const ptPpm = (ptF - 1.0) * 1e6;
      const px = clamp(mapX(ptT), padL, w - padR);
      const py = mapY(ptPpm);

      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.68)';
      ctx.setLineDash([2, 2]);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(px, padT); ctx.lineTo(px, padT + plotH);
      ctx.moveTo(padL, py); ctx.lineTo(w - padR, py);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = COLORS.green;
      ctx.fillRect(px - 2.2, py - 2.2, 4.4, 4.4);

      const btjd = (t0Ref > 2400000 ? (t0Ref - 2457000) : t0Ref) + ptT;
      const txt = `BTJD ${btjd.toFixed(3)} · ΔF ${ptPpm >= 0 ? '+' : ''}${Math.round(ptPpm)} ppm (${(ptF * 100).toFixed(3)}%)`;
      ctx.font = '8px "JetBrains Mono", monospace';
      const tw = ctx.measureText(txt).width + 8;
      const bx = px + tw + 10 < w - padR ? px + 7 : Math.max(padL + 2, px - tw - 7);
      const by = clamp(py - 16, padT + 1, padT + plotH - 15);
      ctx.fillStyle = 'rgba(7, 9, 13, 0.94)';
      ctx.fillRect(bx, by, tw, 14);
      ctx.strokeStyle = COLORS.cyan;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, tw, 14);
      ctx.fillStyle = COLORS.ink;
      ctx.fillText(txt, bx + 4, by + 9.5);
      ctx.restore();
    }

    if (zoomLevel > 1.05) {
      const zTxt = `ZOOM ${zoomLevel.toFixed(1)}× · DBL-CLK RESET`;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      const zw = ctx.measureText(zTxt).width + 8;
      ctx.fillStyle = 'rgba(11, 15, 21, 0.92)';
      ctx.fillRect(w - padR - zw - 2, padT + 1, zw, 13);
      ctx.strokeStyle = COLORS.amber;
      ctx.strokeRect(w - padR - zw - 2, padT + 1, zw, 13);
      ctx.fillStyle = COLORS.amber;
      ctx.fillText(zTxt, w - padR - zw + 2, padT + 10);
    }

    // Crisp compact ΔF (ppm) Y-axis ticks & short tick marks
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    const yTicks = [
      { y: padT, lbl: `+${fmtPpmCompact(yMaxPpm)}` },
      { y: mapY(0), lbl: '0' },
      { y: padT + plotH, lbl: `-${fmtPpmCompact(yMaxPpm)}` },
    ];
    for (const tk of yTicks) {
      ctx.beginPath();
      ctx.moveTo(padL - 3, tk.y);
      ctx.lineTo(padL, tk.y);
      ctx.stroke();
      const ty = tk.y === padT ? tk.y + 6 : (tk.y === padT + plotH ? tk.y - 1 : tk.y + 2.5);
      ctx.fillText(tk.lbl, padL - 5, ty);
    }

    // Evenly spaced BTJD X-axis ticks (zero label overlap!)
    const btjdOffset = t0Ref > 2400000 ? (t0Ref - 2457000) : t0Ref;
    const tickCount = plotW > 360 ? 4 : 3;
    for (let i = 0; i <= tickCount; i++) {
      const frac = i / tickCount;
      const tx = padL + frac * plotW;
      const btjdVal = btjdOffset + tMin + frac * (tMax - tMin);
      ctx.beginPath();
      ctx.moveTo(tx, padT + plotH);
      ctx.lineTo(tx, padT + plotH + 3);
      ctx.stroke();
      ctx.textAlign = i === 0 ? 'left' : (i === tickCount ? 'right' : 'center');
      const lbl = i === 0 ? `BTJD ${btjdVal.toFixed(1)}` : (i === tickCount ? `${btjdVal.toFixed(1)} (σ ${Math.round(sigmaPpm)}ppm)` : btjdVal.toFixed(1));
      ctx.fillText(lbl, tx, h - 3);
    }
    ctx.textAlign = 'left';
  }

  _strokeFluxSeries(ctx, tArr, fArr, tMin, tMax, mapX, mapY, color, lw) {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    let started = false;
    let prevT = null;
    for (let i = 0; i < tArr.length; i++) {
      const t = safeNum(tArr[i], null);
      if (t === null || t < tMin - 0.5 || t > tMax + 0.5) continue;
      const f = safeNum(fArr[i], null);
      if (f === null) {
        started = false;
        continue;
      }
      const x = mapX(t);
      const y = mapY((f - 1.0) * 1e6);
      if (!started || (prevT !== null && t - prevT > 0.65)) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
      prevT = t;
    }
    ctx.stroke();
  }

  _drawDownloadOverlay(ctx, w, h, sec, progress) {
    const barW = Math.min(340, w - 40);
    const x0 = (w - barW) * 0.5;
    const y0 = h * 0.5 - 6;
    ctx.fillStyle = COLORS.inkSec;
    ctx.font = '9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`FETCHING MAST SPOC _lc.fits · SECTOR ${sec?.sector ?? '—'}`, w * 0.5, y0 - 7);
    ctx.strokeStyle = COLORS.cyan;
    ctx.strokeRect(x0, y0, barW, 10);
    ctx.fillStyle = COLORS.cyan;
    ctx.fillRect(x0 + 2, y0 + 2, Math.max(2, (barW - 4) * clamp(progress, 0, 1)), 6);
    ctx.fillStyle = COLORS.muted;
    ctx.font = '8.5px "JetBrains Mono", monospace';
    ctx.fillText(`${Math.round(progress * 100)}% · ${(progress * 2.1).toFixed(2)} / 2.10 MB`, w * 0.5, y0 + 20);
    ctx.textAlign = 'left';
  }

  _renderRotSpectrum(target, sec, stageIdx) {
    const res = setupHiDPICanvas(this.rotCanvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const rot = target?.rotationSpectrum;
    const triggered = Boolean(rot?.triggered) || safeNum(sec?.rotP, null) !== null;
    const peakP = safeNum(rot?.peakPeriod ?? sec?.rotP, null);
    const peakPow = safeNum(rot?.peakPower, 0);

    if (this.rotBadgeEl) {
      if (stageIdx < STAGE_INDEX.ROT_PW) {
        this.rotBadgeEl.textContent = 'STANDBY';
        this.rotBadgeEl.style.color = COLORS.muted;
      } else if (triggered) {
        this.rotBadgeEl.textContent = `PW ON · ${fmtNum(peakP, 2)}d`;
        this.rotBadgeEl.style.color = COLORS.amber;
      } else {
        this.rotBadgeEl.textContent = `QUIET (${fmtNum(peakPow, 2)})`;
        this.rotBadgeEl.style.color = COLORS.muted;
      }
    }

    const periods = Array.isArray(rot?.periods) ? rot.periods : [];
    const power = Array.isArray(rot?.power) ? rot.power : [];
    const maxP = Math.max(0.25, peakPow * 1.18, ...power.map((v) => safeNum(v, 0) || 0));

    // Compact bottom margin for clean 0.15d / 1.0d / 2.5d micro-ticks inside 44px strip
    const plotB = h - 9;
    const plotH = Math.max(8, plotB - 2);
    const mapY = (pw) => plotB - (clamp(pw, 0, maxP) / maxP) * plotH;

    // Crisp dashed 0.15 threshold line
    const threshY = mapY(0.15);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.58)';
    ctx.setLineDash([2, 2]);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(0, threshY);
    ctx.lineTo(w, threshY);
    ctx.stroke();
    ctx.setLineDash([]);

    const pMin = periods.length >= 2 ? safeNum(periods[0], 0.15) : 0.15;
    const pMax = periods.length >= 2 && safeNum(periods[periods.length - 1], 2.5) > pMin
      ? safeNum(periods[periods.length - 1], 2.5)
      : 2.5;
    const mapX = (pv) => ((clamp(pv, pMin, pMax) - pMin) / (pMax - pMin)) * w;

    if (periods.length >= 2 && power.length === periods.length) {
      const isActive = triggered && stageIdx >= STAGE_INDEX.ROT_PW;
      const strokeCol = isActive ? COLORS.amber : COLORS.cyan;

      ctx.beginPath();
      for (let i = 0; i < periods.length; i++) {
        const x = mapX(periods[i]);
        const y = mapY(safeNum(power[i], 0));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.save();
      ctx.lineTo(w, plotB);
      ctx.lineTo(0, plotB);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, 0, 0, plotB);
      grad.addColorStop(0, isActive ? 'rgba(245, 158, 11, 0.30)' : 'rgba(56, 189, 248, 0.20)');
      grad.addColorStop(1, 'rgba(7, 9, 13, 0)');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < periods.length; i++) {
        const x = mapX(periods[i]);
        const y = mapY(safeNum(power[i], 0));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Legible non-clipping Prot peak marker & badge
      if (isActive && peakP !== null && !this._rotHoverPos) {
        const px = mapX(peakP);
        const py = mapY(peakPow);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
        ctx.beginPath();
        ctx.moveTo(px, 1); ctx.lineTo(px, plotB);
        ctx.stroke();
        ctx.fillStyle = COLORS.amber;
        ctx.fillRect(px - 2, py - 2, 4, 4);

        const lbl = `Prot ${peakP.toFixed(2)}d`;
        ctx.font = '7px "JetBrains Mono", monospace';
        const lw = ctx.measureText(lbl).width + 6;
        const bx = px + lw + 4 < w ? px + 3 : Math.max(1, px - lw - 3);
        ctx.fillStyle = 'rgba(7, 9, 13, 0.88)';
        ctx.fillRect(bx, 1, lw, 10);
        ctx.fillStyle = COLORS.amber;
        ctx.fillText(lbl, bx + 3, 8.5);
      }

      // Hover readout
      if (this._rotHoverPos) {
        const hp = pMin + clamp(this._rotHoverPos.x / Math.max(1, w), 0, 1) * (pMax - pMin);
        const idx = findNearestTimeIdx(periods, hp);
        const pVal = safeNum(periods[idx], hp);
        const powVal = safeNum(power[idx], 0);
        const hx = mapX(pVal);
        ctx.strokeStyle = COLORS.cyan;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(hx, 1); ctx.lineTo(hx, plotB);
        ctx.stroke();
        ctx.fillStyle = 'rgba(7, 9, 13, 0.92)';
        ctx.fillRect(2, 1, 88, 10);
        ctx.fillStyle = COLORS.cyan;
        ctx.font = '7px "JetBrains Mono", monospace';
        ctx.fillText(`P=${pVal.toFixed(2)}d · ${powVal.toFixed(2)}`, 4, 8.5);
      }
    }

    // Clean 0.15d — 1.0d — 2.5d bottom micro-ticks
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath();
    ctx.moveTo(0, plotB);
    ctx.lineTo(w, plotB);
    ctx.stroke();
    ctx.fillStyle = COLORS.dim;
    ctx.font = '6.8px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${pMin.toFixed(2)}d`, 2, h - 1);
    if (1.0 > pMin && 1.0 < pMax) {
      ctx.textAlign = 'center';
      ctx.fillText('1.0d', mapX(1.0), h - 1);
    }
    ctx.textAlign = 'right';
    ctx.fillText(`${pMax.toFixed(1)}d`, w - 2, h - 1);
    ctx.textAlign = 'left';
  }
}

function fmtPpmCompact(val) {
  const n = Math.abs(Math.round(val));
  if (n >= 10000) return `${(n / 1000).toFixed(0)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function findNearestTimeIdx(arr, targetVal) {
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
