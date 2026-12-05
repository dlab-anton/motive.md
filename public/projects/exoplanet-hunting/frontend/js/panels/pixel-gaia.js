// ============================================================================
// Exoplanet.md — Panel F: NASA Mission-Control 11x11 TPF, Centroid & Gaia Cone
// Calibrated Palette, Target ⊕ + Diff Photocenter ×, ΔX/ΔY, N/E & ΔG<4 Rings
// ============================================================================

import {
  COLORS,
  STAGE_INDEX,
  clamp,
  escapeHtml,
  fmtNum,
  getBestPass,
  safeNum,
  setupHiDPICanvas,
} from '../constants.js';

export class PixelGaiaPanel {
  constructor() {
    this.pixelCanvas = document.getElementById('canvas-pixel-grid');
    this.cenCanvas = document.getElementById('canvas-centroid');
    this.gaiaCanvas = document.getElementById('canvas-gaia-cone');
    this.tpfTabsEl = document.getElementById('tpf-tabs');
    this.pixelTitleEl = document.getElementById('pixel-grid-title');
    this.crowdsapTagEl = document.getElementById('pixel-crowdsap-tag');
    this.centroidReadoutEl = document.getElementById('centroid-readout');
    this.pmDriftBadgeEl = document.getElementById('pm-drift-badge');
    this.catalogLedsEl = document.getElementById('catalog-leds');
    this.gaiaDetailEl = document.getElementById('gaia-neighbor-detail');

    this.activeTpfTab = 'diffImg';
    this._lastCatKey = '';
    this._lastTargetId = null;
    this._gaiaHitPoints = [];
    this._hoveredGaiaId = null;
    this._selectedGaia = null;
    this._pixelHoverCell = null;
    this._pixelGeom = null;

    this._bindEvents();
  }

  _bindEvents() {
    if (this.tpfTabsEl) {
      this.tpfTabsEl.querySelectorAll('button[data-tpf]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.activeTpfTab = btn.dataset.tpf || 'diffImg';
          this.tpfTabsEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
        });
      });
    }

    if (this.pixelCanvas) {
      this.pixelCanvas.style.cursor = 'crosshair';
      this.pixelCanvas.addEventListener('pointermove', (e) => {
        if (!this._pixelGeom) return;
        const rect = this.pixelCanvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const { ox, oy, cellW, cellH, rows, cols } = this._pixelGeom;
        const c = Math.floor((mx - ox) / cellW);
        const rFromTop = Math.floor((my - oy) / cellH);
        const r = rows - 1 - rFromTop;
        if (c >= 0 && c < cols && r >= 0 && r < rows) {
          this._pixelHoverCell = { r, c };
        } else {
          this._pixelHoverCell = null;
        }
      });
      this.pixelCanvas.addEventListener('pointerleave', () => {
        this._pixelHoverCell = null;
      });
    }

    if (this.gaiaCanvas) {
      const findNearest = (evt) => {
        const rect = this.gaiaCanvas.getBoundingClientRect();
        const mx = evt.clientX - rect.left;
        const my = evt.clientY - rect.top;
        let best = null;
        let bestD = 12;
        for (const pt of this._gaiaHitPoints) {
          const d = Math.hypot(mx - pt.x, my - pt.y);
          if (d < bestD) {
            bestD = d;
            best = pt.data;
          }
        }
        return best;
      };

      this.gaiaCanvas.addEventListener('pointermove', (e) => {
        const hit = findNearest(e);
        this._hoveredGaiaId = hit ? String(hit.source_id || hit.sep) : null;
        this.gaiaCanvas.style.cursor = hit ? 'pointer' : 'default';
        if (hit && !this._selectedGaia) {
          this._updateGaiaDetailBar(hit, false);
        }
      });

      this.gaiaCanvas.addEventListener('pointerleave', () => {
        this._hoveredGaiaId = null;
        if (!this._selectedGaia) this._updateGaiaDetailBar(null, false);
      });

      this.gaiaCanvas.addEventListener('click', (e) => {
        const hit = findNearest(e);
        if (hit) {
          this._selectedGaia = hit;
          this._updateGaiaDetailBar(hit, true);
        } else {
          this._selectedGaia = null;
          this._updateGaiaDetailBar(null, false);
        }
      });
    }
  }

  render(snapshot, activeSectorIdx, selectedPassIdx) {
    const target = snapshot?.target;
    if (target?.ticId !== this._lastTargetId) {
      this._lastTargetId = target?.ticId || null;
      this._selectedGaia = null;
      this._hoveredGaiaId = null;
      this._pixelHoverCell = null;
      this._lastHostTmag = safeNum(target?.star?.tmag, 10.5);
      this._updateGaiaDetailBar(null, false);
    }

    const stageIdx = snapshot?.stageIdx ?? 11;
    const sectors = Array.isArray(target?.sectors) ? target.sectors : [];
    const sec = sectors[activeSectorIdx] || sectors[0] || null;
    const pass = getBestPass(target, selectedPassIdx);
    const tpf = target?.deepVet?.tpf || null;
    const catalogs = target?.deepVet?.catalogs || null;

    const hasTpf = Boolean(tpf && (Array.isArray(tpf.diffImg) || Array.isArray(tpf.ootImg) || Array.isArray(tpf.inImg)));
    if (this.tpfTabsEl) this.tpfTabsEl.classList.toggle('hidden', !hasTpf);

    if (this.pixelTitleEl) {
      this.pixelTitleEl.textContent = hasTpf
        ? `TPF S${tpf.sector ?? '?'} (${this.activeTpfTab.replace('Img', '').toUpperCase()})`
        : '11×11 APERTURE';
    }
    if (this.crowdsapTagEl) {
      const cr = safeNum(sec?.crowdsap ?? target?.star?.crowdsap, null);
      if (hasTpf && safeNum(tpf.offPx, null) !== null) {
        this.crowdsapTagEl.textContent = `OFF ${fmtNum(tpf.offPx, 2)}px (${fmtNum(tpf.offArcsec, 1)}")`;
        this.crowdsapTagEl.style.color = String(tpf.status || '').toLowerCase() === 'pass' ? COLORS.green : COLORS.amber;
      } else {
        this.crowdsapTagEl.textContent = `CROWDSAP ${fmtNum(cr, 3)}`;
        this.crowdsapTagEl.style.color = cr !== null && cr < 0.85 ? COLORS.amber : COLORS.inkSec;
      }
    }

    this._renderPixelGrid(sec, tpf, hasTpf, stageIdx);
    this._renderCentroidBullseye(target, pass, stageIdx);
    this._renderGaiaCone(target, catalogs, stageIdx);

    const catKey = `${target?.ticId}|${stageIdx >= STAGE_INDEX.VET_8GATE ? 1 : 0}|${Boolean(catalogs)}`;
    if (catKey !== this._lastCatKey) {
      this._lastCatKey = catKey;
      this._renderCatalogLeds(target, catalogs);
    }
  }

  _updateGaiaDetailBar(g, locked) {
    if (!this.gaiaDetailEl) return;
    if (!g) {
      this.gaiaDetailEl.innerHTML = '<span class="muted">CLICK ANY GAIA DR3 STAR IN 60" CONE TO INSPECT DILUTION &amp; RUWE</span>';
      return;
    }
    const gmag = safeNum(g.phot_g_mean_mag ?? g.gmag, null);
    const hostMag = safeNum(this._lastHostTmag, 10.5);
    const deltaG = gmag !== null ? gmag - hostMag : null;
    const dilutionPct = deltaG !== null ? (100 / (1 + Math.pow(10, 0.4 * deltaG))) : null;
    const sep = safeNum(g.sep ?? g.sepArcsec, null);
    const ruwe = safeNum(g.ruwe, null);
    const inStamp = sep !== null && sep <= 115.5;
    const inAp = sep !== null && sep <= 42;

    this.gaiaDetailEl.innerHTML =
      `<span style="color:${locked ? COLORS.cyan : COLORS.inkSec}">GAIA ${escapeHtml(String(g.source_id || '—').slice(-9))}</span> · ` +
      `SEP <b>${fmtNum(sep, 1)}"</b> · G <b>${fmtNum(gmag, 2)}</b> (ΔG ${deltaG !== null ? (deltaG >= 0 ? '+' : '') + deltaG.toFixed(1) : '—'}) · ` +
      `DIL <b>${dilutionPct !== null ? dilutionPct.toFixed(2) + '%' : '—'}</b> · ` +
      `RUWE <b style="color:${ruwe !== null && ruwe > 1.4 ? COLORS.red : COLORS.green}">${fmtNum(ruwe, 2)}</b> · ` +
      `11×11: <b>${inStamp ? (inAp ? 'IN AP' : 'STAMP') : 'OUT'}</b>`;
  }

  _renderPixelGrid(sec, tpf, hasTpf, stageIdx) {
    const res = setupHiDPICanvas(this.pixelCanvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const apMask = (hasTpf && Array.isArray(tpf.aperture)) ? tpf.aperture : sec?.aperture11x11;
    const imgGrid = hasTpf ? (tpf[this.activeTpfTab] || tpf.diffImg || tpf.ootImg) : null;

    if (!apMask && !imgGrid) {
      this._pixelGeom = null;
      ctx.fillStyle = COLORS.muted;
      ctx.font = '8.5px "JetBrains Mono", monospace';
      ctx.fillText('NO 11×11 PIXELS', 8, h * 0.5);
      return;
    }

    const rows = (imgGrid || apMask).length;
    const cols = ((imgGrid || apMask)[0] || []).length || 11;
    const leftMargin = 13;
    const barSpace = 11;
    const botMargin = 15;
    const topMargin = 3;
    const gridSize = Math.max(20, Math.min(w - leftMargin - barSpace - 4, h - topMargin - botMargin));
    const cellW = gridSize / cols;
    const cellH = gridSize / rows;
    const ox = leftMargin + (w - leftMargin - barSpace - gridSize) * 0.5;
    const oy = topMargin + (h - topMargin - botMargin - gridSize) * 0.5;
    this._pixelGeom = { ox, oy, cellW, cellH, rows, cols };

    const isDiff = hasTpf && this.activeTpfTab === 'diffImg';
    let vMin = 0;
    let vMax = 1;
    let vAbsMax = 1;
    if (imgGrid) {
      const vals = [];
      for (const r of imgGrid) {
        if (!Array.isArray(r)) continue;
        for (const v of r) {
          const n = safeNum(v, null);
          if (n !== null) vals.push(n);
        }
      }
      if (vals.length) {
        vMin = Math.min(...vals);
        vMax = Math.max(...vals);
        vAbsMax = Math.max(Math.abs(vMin), Math.abs(vMax), 1e-4);
        if (vMax <= vMin) vMax = vMin + 1;
      }
    }

    // Render 11x11 cells
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = ox + c * cellW;
        const y = oy + (rows - 1 - r) * cellH;
        const maskVal = apMask?.[r]?.[c] ?? 0;

        if (imgGrid && stageIdx >= STAGE_INDEX.FITS_HASH) {
          const rawV = safeNum(imgGrid?.[r]?.[c], 0);
          if (isDiff) {
            ctx.fillStyle = lutDiverging(clamp(rawV / vAbsMax, -1, 1));
          } else {
            const lin = clamp((rawV - vMin) / (vMax - vMin), 0, 1);
            const norm = Math.log1p(lin * 9) / Math.log(10);
            ctx.fillStyle = lutThermal(norm);
          }
          ctx.fillRect(x, y, cellW - 0.5, cellH - 0.5);
        } else {
          const isOpt = (maskVal & 2) > 0;
          const isBg = (maskVal & 4) > 0;
          const isCol = (maskVal & 1) > 0;
          const distC = Math.hypot(c - (cols - 1) * 0.5, r - (rows - 1) * 0.5);
          const psf = Math.exp(-distC * distC / 5.5);
          ctx.fillStyle = isOpt ? lutThermal(0.30 + 0.55 * psf)
            : isBg ? 'rgba(30, 39, 54, 0.55)'
            : isCol ? '#0C121D'
            : '#07090D';
          ctx.fillRect(x, y, cellW - 0.5, cellH - 0.5);
        }
      }
    }

    // Subtle 0 / 5 / 10 pixel coordinate ticks on left & bottom margins
    ctx.fillStyle = COLORS.dim;
    ctx.font = '6.8px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    for (const rIdx of [0, 5, 10]) {
      if (rIdx >= rows) continue;
      const py = oy + (rows - 1 - rIdx + 0.5) * cellH + 2;
      ctx.fillText(String(rIdx), ox - 2, py);
    }
    ctx.textAlign = 'center';
    for (const cIdx of [0, 5, 10]) {
      if (cIdx >= cols) continue;
      const px = ox + (cIdx + 0.5) * cellW;
      ctx.fillText(String(cIdx), px, oy + gridSize + 7);
    }
    ctx.textAlign = 'left';

    // Crisp Glowing NASA-Sky Cyan Outer Perimeter Contour around SPOC Aperture (bit & 2)
    if (apMask) {
      const isAp = (r, c) => (r >= 0 && r < rows && c >= 0 && c < cols && ((apMask[r]?.[c] ?? 0) & 2) > 0);
      const drawContour = () => {
        ctx.beginPath();
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if (!isAp(r, c)) continue;
            const x = ox + c * cellW;
            const y = oy + (rows - 1 - r) * cellH;
            if (!isAp(r + 1, c)) { ctx.moveTo(x, y); ctx.lineTo(x + cellW, y); }
            if (!isAp(r - 1, c)) { ctx.moveTo(x, y + cellH); ctx.lineTo(x + cellW, y + cellH); }
            if (!isAp(r, c - 1)) { ctx.moveTo(x, y); ctx.lineTo(x, y + cellH); }
            if (!isAp(r, c + 1)) { ctx.moveTo(x + cellW, y); ctx.lineTo(x + cellW, y + cellH); }
          }
        }
      };
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.34)';
      ctx.lineWidth = 3.0;
      drawContour();
      ctx.stroke();

      ctx.strokeStyle = COLORS.cyan;
      ctx.lineWidth = 1.2;
      drawContour();
      ctx.stroke();
      ctx.restore();
    }

    // Subtle right-edge colorbar strip
    const cbX = ox + gridSize + 4;
    const cbW = 4;
    const cbSteps = 24;
    for (let i = 0; i < cbSteps; i++) {
      const frac = 1 - i / (cbSteps - 1);
      ctx.fillStyle = isDiff ? lutDiverging(frac * 2 - 1) : lutThermal(frac);
      ctx.fillRect(cbX, oy + (i / cbSteps) * gridSize, cbW, Math.ceil(gridSize / cbSteps));
    }
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 0.7;
    ctx.strokeRect(cbX, oy, cbW, gridSize);

    const toPx = (cxVal, cyVal) => ({
      x: ox + (cxVal + 0.5) * cellW,
      y: oy + (rows - 1 - cyVal + 0.5) * cellH,
    });

    // Target Center Crosshair (⊕) at stamp center (5, 5) (or OOT centroid when TPF present)
    const ootPos = (hasTpf && Array.isArray(tpf.ootCen))
      ? toPx(safeNum(tpf.ootCen[0], 5), safeNum(tpf.ootCen[1], 5))
      : toPx((cols - 1) * 0.5, (rows - 1) * 0.5);

    ctx.save();
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.9)';
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.arc(ootPos.x, ootPos.y, 3.6, 0, Math.PI * 2);
    ctx.moveTo(ootPos.x - 5.2, ootPos.y); ctx.lineTo(ootPos.x + 5.2, ootPos.y);
    ctx.moveTo(ootPos.x, ootPos.y - 5.2); ctx.lineTo(ootPos.x, ootPos.y + 5.2);
    ctx.stroke();
    ctx.restore();

    // Weighted Difference-Image Photocenter (×) & 0.75px pass ring in DIFF mode (or TPF mode)
    if (hasTpf) {
      let diffC = Array.isArray(tpf.diffCen) ? [safeNum(tpf.diffCen[0], 5), safeNum(tpf.diffCen[1], 5)] : null;
      if (!diffC && isDiff && imgGrid) {
        // Compute positive-flux weighted photocenter directly from diffImg
        let sumW = 0; let sumX = 0; let sumY = 0;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const v = Math.max(0, safeNum(imgGrid?.[r]?.[c], 0));
            sumW += v;
            sumX += v * c;
            sumY += v * r;
          }
        }
        if (sumW > 0) diffC = [sumX / sumW, sumY / sumW];
      }

      if (diffC) {
        const dif = toPx(diffC[0], diffC[1]);
        ctx.save();
        ctx.setLineDash([2, 2]);
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.8)';
        ctx.beginPath();
        ctx.arc(ootPos.x, ootPos.y, 0.75 * cellW, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        const difCol = tpf.peakInAp === false ? COLORS.red : COLORS.amber;
        ctx.strokeStyle = difCol;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(dif.x - 4, dif.y - 4); ctx.lineTo(dif.x + 4, dif.y + 4);
        ctx.moveTo(dif.x + 4, dif.y - 4); ctx.lineTo(dif.x - 4, dif.y + 4);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Hover pixel highlight & readout
    if (this._pixelHoverCell) {
      const { r, c } = this._pixelHoverCell;
      const hx = ox + c * cellW;
      const hy = oy + (rows - 1 - r) * cellH;
      ctx.strokeStyle = '#F1F5F9';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(hx + 0.5, hy + 0.5, cellW - 1, cellH - 1);

      const maskVal = apMask?.[r]?.[c] ?? 0;
      const inApStr = (maskVal & 2) > 0 ? 'IN AP' : ((maskVal & 4) > 0 ? 'BG' : 'OUT');
      const valStr = imgGrid ? fmtNum(imgGrid?.[r]?.[c], 1) : `B${maskVal}`;
      ctx.fillStyle = COLORS.cyan;
      ctx.font = '7px "JetBrains Mono", monospace';
      ctx.fillText(`(${c},${r}) ${valStr} · ${inApStr}`, 3, h - 1);
    } else {
      ctx.fillStyle = COLORS.dim;
      ctx.font = '7px "JetBrains Mono", monospace';
      ctx.fillText(`21"/px · ${isDiff ? '⊕CTR ×DIFF' : '⊕CTR SPOC'}`, 3, h - 1);
    }
  }

  _renderCentroidBullseye(target, pass, stageIdx) {
    const res = setupHiDPICanvas(this.cenCanvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const cen = pass?.vetting?.centroid;
    const shiftPx = safeNum(cen?.shiftPx, null);
    const sig = safeNum(cen?.sigma, null);
    const st = String(cen?.status || '').toLowerCase();

    if (this.centroidReadoutEl) {
      if (shiftPx !== null) {
        this.centroidReadoutEl.textContent = `${(shiftPx * 1000).toFixed(2)}mpx · ${fmtNum(sig, 1)}σ`;
        this.centroidReadoutEl.style.color = st === 'fail' ? COLORS.red : COLORS.green;
      } else {
        this.centroidReadoutEl.textContent = '— mpx';
        this.centroidReadoutEl.style.color = COLORS.muted;
      }
    }

    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.max(16, Math.min(w, h) * 0.40);
    const shiftMpx = (shiftPx ?? 0) * 1000;

    // Labeled range rings: 25/50/100 mpx for large shifts, or high-precision 2/4/8 mpx for sub-mpx targets
    const useLargeScale = shiftMpx > 6.5;
    const rings = useLargeScale ? [25, 50, 100] : [2, 4, 8];
    const limitMpx = useLargeScale ? 100 : 4;
    const maxScaleMpx = Math.max(rings[2] * 1.12, shiftMpx * 1.2);
    const pxPerMpx = maxR / maxScaleMpx;

    // ΔX / ΔY crosshairs with tick marks
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(cx - maxR, cy); ctx.lineTo(cx + maxR, cy);
    ctx.moveTo(cx, cy - maxR); ctx.lineTo(cx, cy + maxR);
    ctx.stroke();

    // Concentric rings with ring labels
    for (const rVal of rings) {
      const rPx = clamp(rVal * pxPerMpx, 5, maxR);
      ctx.save();
      if (rVal === limitMpx) {
        ctx.setLineDash([3, 2]);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.8)';
      } else {
        ctx.strokeStyle = 'rgba(30, 39, 54, 0.95)';
      }
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // ΔX / ΔY axis markers
    ctx.fillStyle = COLORS.dim;
    ctx.font = '7px "JetBrains Mono", monospace';
    ctx.fillText('ΔY', cx + 3, cy - maxR + 6);
    ctx.fillText('ΔX', cx + maxR - 11, cy - 3);

    if (stageIdx >= STAGE_INDEX.VET_8GATE && cen && shiftPx !== null) {
      const dxMpx = safeNum(cen.dxIn, null) !== null && safeNum(cen.dxOot, null) !== null
        ? (Number(cen.dxIn) - Number(cen.dxOot)) * 1000
        : shiftMpx * 0.72;
      const dyMpx = safeNum(cen.dyIn, null) !== null && safeNum(cen.dyOot, null) !== null
        ? (Number(cen.dyIn) - Number(cen.dyOot)) * 1000
        : shiftMpx * 0.69;

      const tx = cx + clamp(dxMpx * pxPerMpx, -maxR * 0.94, maxR * 0.94);
      const ty = cy - clamp(dyMpx * pxPerMpx, -maxR * 0.94, maxR * 0.94);

      const errMpx = sig && sig > 0.1 ? clamp(shiftMpx / sig, 0.35, maxScaleMpx * 0.25) : maxScaleMpx * 0.1;
      const errPx = clamp(errMpx * pxPerMpx, 4, maxR * 0.36);
      const isFail = st === 'fail';
      const col = isFail ? COLORS.red : COLORS.green;

      const seed = parseInt(String(target?.ticId || '77').slice(-4), 10) || 77;
      for (let i = 0; i < 14; i++) {
        const a1 = ((i * 2.399) + seed) % (Math.PI * 2);
        const r1 = (0.3 + 0.65 * ((Math.sin(i * 19.1 + seed) + 1) * 0.5)) * errPx;
        ctx.fillStyle = 'rgba(56, 189, 248, 0.34)';
        ctx.fillRect(cx + Math.cos(a1) * r1 - 1, cy + Math.sin(a1) * r1 - 1, 2, 2);

        const a2 = ((i * 2.399) + seed * 1.7) % (Math.PI * 2);
        const r2 = (0.3 + 0.65 * ((Math.cos(i * 13.7 + seed) + 1) * 0.5)) * errPx;
        ctx.fillStyle = isFail ? 'rgba(239, 68, 68, 0.38)' : 'rgba(34, 197, 94, 0.38)';
        ctx.fillRect(tx + Math.cos(a2) * r2 - 1, ty + Math.sin(a2) * r2 - 1, 2, 2);
      }

      // 1σ centroid ellipse
      ctx.save();
      ctx.strokeStyle = isFail ? 'rgba(239, 68, 68, 0.55)' : 'rgba(34, 197, 94, 0.55)';
      ctx.setLineDash([2, 2]);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.ellipse(tx, ty, errPx * 1.15, errPx * 0.88, 0.35, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // OOT origin dot
      ctx.fillStyle = COLORS.cyan;
      ctx.fillRect(cx - 2.2, cy - 2.2, 4.4, 4.4);

      // Glowing shift arrow
      ctx.save();
      ctx.strokeStyle = isFail ? 'rgba(239, 68, 68, 0.34)' : 'rgba(34, 197, 94, 0.34)';
      ctx.lineWidth = 3.8;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(tx, ty); ctx.stroke();

      ctx.strokeStyle = col;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(tx, ty); ctx.stroke();

      const ang = Math.atan2(ty - cy, tx - cx);
      if (Math.hypot(tx - cx, ty - cy) > 5) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - 6 * Math.cos(ang - 0.45), ty - 6 * Math.sin(ang - 0.45));
        ctx.lineTo(tx - 6 * Math.cos(ang + 0.45), ty - 6 * Math.sin(ang + 0.45));
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(tx, ty, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      ctx.fillStyle = col;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.fillText(`Δr ${shiftMpx.toFixed(1)}mpx`, 4, 10);

      // Crisp bottom-left ON-TARGET / SHIFT WARN badge
      const statusTxt = isFail ? 'SHIFT WARN' : 'ON-TARGET';
      const sw = ctx.measureText(statusTxt).width + 6;
      ctx.fillStyle = isFail ? 'rgba(239, 68, 68, 0.16)' : 'rgba(34, 197, 94, 0.16)';
      ctx.fillRect(3, h - 12, sw, 10);
      ctx.strokeStyle = col;
      ctx.lineWidth = 0.8;
      ctx.strokeRect(3, h - 12, sw, 10);
      ctx.fillStyle = col;
      ctx.font = '7px "JetBrains Mono", monospace';
      ctx.fillText(statusTxt, 6, h - 4.5);
    }

    ctx.fillStyle = COLORS.dim;
    ctx.font = '7px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${rings.join('/')}mpx`, w - 3, h - 3);
    ctx.textAlign = 'left';
  }

  _renderGaiaCone(target, catalogs, stageIdx) {
    const res = setupHiDPICanvas(this.gaiaCanvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const r60 = Math.max(14, Math.min(w, h) * 0.41);

    // Subtle slow calibrated radar sweep beam
    const sweepAng = (performance.now() * 0.00075) % (Math.PI * 2);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r60, sweepAng - 0.42, sweepAng);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.07)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.34)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweepAng) * r60, cy + Math.sin(sweepAng) * r60);
    ctx.stroke();
    ctx.restore();

    // Concentric 21" (1px), 42", 60" range rings
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 0.8;
    for (const frac of [21 / 60, 42 / 60, 1]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r60 * frac, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 21" TESS single-pixel dashed reference square (1 PX = 21")
    const pxHalf = r60 * (10.5 / 60);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
    ctx.setLineDash([2, 2]);
    ctx.strokeRect(cx - pxHalf, cy - pxHalf, pxHalf * 2, pxHalf * 2);
    ctx.setLineDash([]);

    ctx.strokeStyle = 'rgba(30, 39, 54, 0.85)';
    ctx.beginPath();
    ctx.moveTo(cx - r60, cy); ctx.lineTo(cx + r60, cy);
    ctx.moveTo(cx, cy - r60); ctx.lineTo(cx, cy + r60);
    ctx.stroke();

    // Astronomical N (top) & E (left) compass markers
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', cx, Math.max(8, cy - r60 - 2));
    ctx.textAlign = 'left';
    ctx.fillText('E', Math.max(2, cx - r60 - 9), cy + 2.5);

    // Target center marker
    ctx.fillStyle = COLORS.cyan;
    ctx.fillRect(cx - 2, cy - 2, 4, 4);

    const pmWarn = Boolean(catalogs?.pmEpochWarning);
    if (this.pmDriftBadgeEl) {
      this.pmDriftBadgeEl.classList.toggle('hidden', !pmWarn);
    }

    const pmra = safeNum(target?.star?.pmra, null);
    const pmdec = safeNum(target?.star?.pmdec, null);
    if (pmWarn || (pmra !== null && pmdec !== null && Math.hypot(pmra, pmdec) > 150)) {
      const dxArc = pmra !== null ? (pmra * 16) / 1000 : 12;
      const dyArc = pmdec !== null ? (pmdec * 16) / 1000 : -14;
      const vx = cx + clamp((dxArc / 60) * r60, -r60 * 0.85, r60 * 0.85);
      const vy = cy - clamp((dyArc / 60) * r60, -r60 * 0.85, r60 * 0.85);
      ctx.strokeStyle = COLORS.amber;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(vx, vy);
      ctx.stroke();
      ctx.fillStyle = COLORS.amber;
      ctx.fillRect(vx - 2, vy - 2, 4, 4);
    }

    this._gaiaHitPoints = [];
    const gaia = Array.isArray(catalogs?.gaiaDr3) ? catalogs.gaiaDr3 : [];
    const hostMag = safeNum(target?.star?.tmag, 10.5);
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.008);

    if (stageIdx >= STAGE_INDEX.VET_8GATE && gaia.length > 0) {
      gaia.forEach((g, idx) => {
        const sep = safeNum(g.sep ?? g.sepArcsec, null);
        if (sep === null || sep > 62) return;
        const gmag = safeNum(g.phot_g_mean_mag ?? g.gmag, 15);
        const deltaG = gmag - hostMag;
        const isBrightContam = deltaG < 4.0;
        const ruwe = safeNum(g.ruwe, 1.0);
        const nss = safeNum(g.non_single_star, 0);
        const isBinRisk = ruwe > 1.4 || nss !== 0;

        let x;
        let y;
        if (safeNum(g.dxArcsec, null) !== null && safeNum(g.dyArcsec, null) !== null) {
          x = cx + (Number(g.dxArcsec) / 60) * r60;
          y = cy - (Number(g.dyArcsec) / 60) * r60;
        } else {
          const ang = ((idx * 2.39996) + (sep * 0.37)) % (Math.PI * 2);
          const rad = (sep / 60) * r60;
          x = cx + Math.cos(ang) * rad;
          y = cy + Math.sin(ang) * rad;
        }

        const sz = clamp(4.6 - (gmag - 10) * 0.25, 2.2, 5.0);
        const gid = String(g.source_id || g.sep);
        const isSel = this._selectedGaia && String(this._selectedGaia.source_id || this._selectedGaia.sep) === gid;
        const isHov = this._hoveredGaiaId === gid;

        // Subtle amber dilution ring around bright nearby contaminators (ΔG < 4 mag)
        if (isBrightContam) {
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(x, y, sz + 2.6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        ctx.fillStyle = isBinRisk ? COLORS.red : (sep <= 21 ? COLORS.amber : COLORS.inkSec);
        ctx.beginPath();
        ctx.arc(x, y, sz, 0, Math.PI * 2);
        ctx.fill();

        if (isSel) {
          const rr = sz + 3.2 + pulse * 1.6;
          ctx.strokeStyle = COLORS.green;
          ctx.lineWidth = 1.35;
          ctx.beginPath();
          ctx.arc(x, y, rr, 0, Math.PI * 2);
          ctx.stroke();
        } else if (isHov) {
          ctx.strokeStyle = COLORS.cyan;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.arc(x, y, sz + 3.4, 0, Math.PI * 2);
          ctx.stroke();
        }

        this._gaiaHitPoints.push({ x, y, r: sz, data: g });
      });
    }

    ctx.fillStyle = COLORS.cyan;
    ctx.font = '6.8px "JetBrains Mono", monospace';
    ctx.fillText('21"(1px)', cx + r60 * (21 / 60) + 1, cy - 2);
    ctx.fillStyle = COLORS.dim;
    ctx.fillText('60"', cx + r60 - 13, cy - 2);
  }

  _renderCatalogLeds(target, catalogs) {
    if (!this.catalogLedsEl) return;
    if (!catalogs) {
      this.catalogLedsEl.innerHTML = `
        <div class="cat-led-row"><span>NEA TOI</span><span class="muted">COHORT</span></div>
        <div class="cat-led-row"><span>NEA CP</span><span class="muted">COHORT</span></div>
        <div class="cat-led-row"><span>EXOFOP</span><span class="muted">COHORT</span></div>
        <div class="cat-led-row"><span>SIMBAD</span><span class="muted">N/R</span></div>
        <div class="cat-led-row"><span>GAIA DR3</span><span class="muted">N/R</span></div>`;
      return;
    }

    const lenOf = (v) => Array.isArray(v) ? v.length : (safeNum(v, 0) || 0);
    const nToi = lenOf(catalogs.neaToi);
    const nConf = lenOf(catalogs.neaConfirmed);
    const nCtoi = lenOf(catalogs.exofopCtoi);
    const nGaia = lenOf(catalogs.gaiaDr3);
    const simErr = catalogs.simbadErr ? String(catalogs.simbadErr) : null;
    const ruweWarn = Array.isArray(catalogs.gaiaDr3) && catalogs.gaiaDr3.some((g) => safeNum(g.ruwe, 1) > 1.4);

    const rows = [
      { k: 'NEA TOI', v: `${nToi}`, cls: nToi === 0 ? 'status-PROMISING' : 'status-MARGINAL' },
      { k: 'NEA CP', v: `${nConf}`, cls: nConf === 0 ? 'status-PROMISING' : 'status-MARGINAL' },
      { k: 'EXOFOP', v: `${nCtoi} CTOI`, cls: nCtoi === 0 ? 'status-PROMISING' : 'status-MARGINAL' },
      {
        k: 'SIMBAD',
        v: simErr ? (simErr.includes('404') ? 'ERR 404' : 'ERR') : 'OK',
        cls: simErr ? 'status-MARGINAL' : 'status-PROMISING',
        tip: simErr || 'SIMBAD TAP OK',
      },
      {
        k: 'GAIA DR3',
        v: `${nGaia}${ruweWarn ? ' RUWE!' : ''}`,
        cls: ruweWarn ? 'status-FALSE_POSITIVE' : 'status-NULL',
      },
    ];

    this.catalogLedsEl.innerHTML = rows.map((r) =>
      `<div class="cat-led-row" title="${escapeHtml(r.tip || r.k)}">
         <span>${escapeHtml(r.k)}</span>
         <span class="ledger-status-tag ${r.cls}">${escapeHtml(r.v)}</span>
       </div>`
    ).join('');
  }
}

/**
 * Calibrated thermal colormap: deep obsidian-blue -> NASA sky-blue -> amber -> warm white
 */
function lutThermal(t) {
  const x = clamp(t, 0, 1);
  let r; let g; let b;
  if (x < 0.36) {
    const f = x / 0.36;
    r = 7 + f * 18;
    g = 11 + f * 118;
    b = 20 + f * 175;
  } else if (x < 0.74) {
    const f = (x - 0.36) / 0.38;
    r = 25 + f * 220;
    g = 129 + f * 48;
    b = 195 - f * 176;
  } else {
    const f = (x - 0.74) / 0.26;
    r = 245 + f * 10;
    g = 177 + f * 72;
    b = 19 + f * 228;
  }
  return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
}

/**
 * Diverging DIFF colormap: negative sky-blue <-> obsidian zero <-> positive amber-red
 */
function lutDiverging(v) {
  const x = clamp(v, -1, 1);
  if (x < 0) {
    const f = -x;
    return `rgb(${Math.round(9 + f * 47)},${Math.round(14 + f * 175)},${Math.round(22 + f * 226)})`;
  }
  const f = x;
  return `rgb(${Math.round(9 + f * 230)},${Math.round(14 + f * 96)},${Math.round(22 + f * 32)})`;
}
