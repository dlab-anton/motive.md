// ============================================================================
// Exoplanet.md — Catalog & Star Explorer View ([✦] CATALOG)
// Interactive HR Diagram, Full-Survey Sky Map, Veto Breakdown & 58+ Star Table
// ============================================================================

import {
  COLORS,
  clamp,
  copyToClipboard,
  escapeHtml,
  fmtNum,
  fmtPpm,
  inferSpectralClass,
  safeNum,
  setupHiDPICanvas,
  shortStatus,
  statusColor,
  statusCssClass,
} from '../constants.js';

export class CatalogView {
  constructor(dataStore, onOpenTarget, buildShareUrl = null, opts = {}) {
    this.store = dataStore;
    this.onOpenTarget = onOpenTarget || (() => {});
    this.buildShareUrl = buildShareUrl;
    this.onRefreshLocal = opts.onRefreshLocal || null;

    this.hrCanvas = document.getElementById('canvas-catalog-hr');
    this.skyCanvas = document.getElementById('canvas-catalog-sky');
    this.vetoBarsEl = document.getElementById('catalog-veto-bars');
    this.tooltipEl = document.getElementById('catalog-plot-tooltip');
    this.sourceBadgeEl = document.getElementById('cat-source-badge');
    this.btnRefreshLocal = document.getElementById('btn-cat-refresh-local');

    this.searchInput = document.getElementById('cat-search');
    this.btnToggleMine = document.getElementById('btn-cat-toggle-mine');
    this.runKindPillsEl = document.getElementById('cat-run-kind-pills');
    this.statusPillsEl = document.getElementById('cat-status-pills');
    this.spectralPillsEl = document.getElementById('cat-spectral-pills');
    this.flagSelect = document.getElementById('cat-flag-select');
    this.sortSelect = document.getElementById('cat-sort-select');
    this.countEl = document.getElementById('cat-result-count');
    this.tableBodyEl = document.getElementById('cat-table-body');

    this.allTargets = [];
    this.filters = {
      q: '',
      showMine: true,
      runKind: 'ALL', // 'ALL' | 'BLIND' | 'CONTROL'
      status: 'ALL',
      spectral: 'ALL',
      flag: 'ALL',
      veto: 'ALL',
      sort: 'snr',
    };

    this._loaded = false;
    this._hrHits = [];
    this._skyHits = [];

    this._bindEvents();
  }

  _bindEvents() {
    this.searchInput?.addEventListener('input', () => {
      this.filters.q = this.searchInput.value.trim().toLowerCase();
      this.render();
    });

    this.btnToggleMine?.addEventListener('click', () => {
      this.filters.showMine = !this.filters.showMine;
      this.btnToggleMine.classList.toggle('active', this.filters.showMine);
      this.btnToggleMine.textContent = this.filters.showMine ? 'MY DISCOVERIES: ON' : 'MY DISCOVERIES: OFF';
      this.render();
    });

    this.runKindPillsEl?.querySelectorAll('button[data-cat-kind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filters.runKind = btn.dataset.catKind || 'ALL';
        this.runKindPillsEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
        this.render();
      });
    });

    this.statusPillsEl?.querySelectorAll('button[data-cat-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filters.status = btn.dataset.catStatus || 'ALL';
        this.filters.veto = 'ALL';
        this.statusPillsEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
        this.render();
      });
    });

    this.spectralPillsEl?.querySelectorAll('button[data-cat-spec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filters.spectral = btn.dataset.catSpec || 'ALL';
        this.spectralPillsEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
        this.render();
      });
    });

    this.flagSelect?.addEventListener('change', () => {
      this.filters.flag = this.flagSelect.value || 'ALL';
      this.render();
    });

    this.sortSelect?.addEventListener('change', () => {
      this.filters.sort = this.sortSelect.value || 'snr';
      this.render();
    });

    this.btnRefreshLocal?.addEventListener('click', async () => {
      if (!this.onRefreshLocal || !this.btnRefreshLocal) return;
      this.btnRefreshLocal.textContent = 'SYNCING…';
      this.btnRefreshLocal.disabled = true;
      try {
        await this.onRefreshLocal();
      } finally {
        this.btnRefreshLocal.textContent = '↻ SYNC LOCAL';
        this.btnRefreshLocal.disabled = false;
      }
    });

    // Interactive hover + click on HR Diagram and All-Sky Canvas
    this._bindCanvasInteraction(this.hrCanvas, () => this._hrHits);
    this._bindCanvasInteraction(this.skyCanvas, () => this._skyHits);
  }

  _bindCanvasInteraction(canvas, getHits) {
    if (!canvas) return;
    const findHit = (evt) => {
      const rect = canvas.getBoundingClientRect();
      const mx = evt.clientX - rect.left;
      const my = evt.clientY - rect.top;
      let best = null;
      let bestD = 11;
      for (const h of getHits()) {
        const d = Math.hypot(mx - h.x, my - h.y);
        if (d < bestD) {
          bestD = d;
          best = h.target;
        }
      }
      return best;
    };

    canvas.addEventListener('pointermove', (e) => {
      const hit = findHit(e);
      canvas.style.cursor = hit ? 'pointer' : 'default';
      if (this.tooltipEl) {
        if (hit) {
          this.tooltipEl.classList.remove('hidden');
          this.tooltipEl.style.left = `${Math.min(window.innerWidth - 230, e.clientX + 12)}px`;
          this.tooltipEl.style.top = `${Math.max(8, e.clientY - 46)}px`;
          const localSuffix = this.store.isLocalOnlyRun(hit.runId) ? ' · LOCAL ONLY' : '';
          this.tooltipEl.innerHTML =
            `<div style="color:${COLORS.cyan};font-weight:700">${escapeHtml(hit.label)}</div>` +
            `<div>${escapeHtml(inferSpectralClass(hit.teff, hit.spectralClass))} · ${fmtNum(hit.teff, 0, 'K')} · ${fmtNum(hit.radiusRsun, 3, ' R☉')}</div>` +
            `<div>STATUS ${escapeHtml(hit.status)} · SNR ${fmtNum(hit.snr, 1)}${localSuffix} · CLICK TO OPEN</div>`;
        } else {
          this.tooltipEl.classList.add('hidden');
        }
      }
    });

    canvas.addEventListener('pointerleave', () => {
      this.tooltipEl?.classList.add('hidden');
    });

    canvas.addEventListener('click', (e) => {
      const hit = findHit(e);
      if (hit) {
        this.tooltipEl?.classList.add('hidden');
        this.onOpenTarget(hit.runId, hit.ticId);
      }
    });
  }

  invalidate() {
    this._loaded = false;
    this.updateSourceBanner();
  }

  updateSourceBanner({ connected = true } = {}) {
    const isLocal = this.store.isLocalMode();
    const runCount = this.store.getRunsMeta().length;
    if (this.sourceBadgeEl) {
      if (!isLocal) {
        this.sourceBadgeEl.className = 'chip chip-cyan';
        this.sourceBadgeEl.textContent = `SOURCE: PUBLIC ARCHIVE (${runCount} RUNS)`;
      } else if (!connected && !this.store.isSameOriginLocal()) {
        this.sourceBadgeEl.className = 'chip chip-amber';
        this.sourceBadgeEl.textContent = `LOCAL OFFLINE · ${this.store.getLocalDisplayOrigin()}`;
      } else {
        this.sourceBadgeEl.className = 'chip chip-green';
        this.sourceBadgeEl.textContent = `SOURCE: LOCAL (${this.store.getLocalDisplayOrigin()} · ${runCount} RUNS · AUTO-SYNC)`;
      }
    }
    if (this.btnRefreshLocal) {
      this.btnRefreshLocal.classList.toggle('hidden', !isLocal);
    }
  }

  async reload() {
    this._loaded = false;
    const idx = await this.store.loadCatalogIndex({ force: true });
    this.allTargets = Array.isArray(idx?.targets) ? idx.targets : [];
    this._populateFlagDropdown();
    this._updateStatusPillCounts();
    this._loaded = true;
    this.updateSourceBanner({ connected: !this.store.lastLocalError });
    requestAnimationFrame(() => this.render());
  }

  async ensureLoaded() {
    this.updateSourceBanner({ connected: !this.store.lastLocalError });
    if (this._loaded) {
      requestAnimationFrame(() => this.render());
      return;
    }
    const idx = await this.store.loadCatalogIndex();
    this.allTargets = Array.isArray(idx?.targets) ? idx.targets : [];
    this._populateFlagDropdown();
    this._updateStatusPillCounts();
    this._loaded = true;
    this.updateSourceBanner({ connected: !this.store.lastLocalError });
    requestAnimationFrame(() => this.render());
  }

  _updateStatusPillCounts() {
    if (!this.statusPillsEl) return;
    const counts = { ALL: this.allTargets.length, CANDIDATE: 0, PROMISING: 0, MARGINAL: 0, FALSE_POSITIVE: 0, INCONCLUSIVE: 0, NULL: 0 };
    for (const t of this.allTargets) {
      const st = String(t.status || 'NULL').toUpperCase();
      if (st in counts) counts[st] += 1;
      else if (st === 'KNOWN_ALIAS') counts.NULL += 1;
      else counts.INCONCLUSIVE += 1;
    }
    const labels = { ALL: 'ALL', CANDIDATE: 'CAND', PROMISING: 'PROM', MARGINAL: 'MARG', FALSE_POSITIVE: 'FP', INCONCLUSIVE: 'INCONC', NULL: 'NULL' };
    this.statusPillsEl.querySelectorAll('button[data-cat-status]').forEach((btn) => {
      const k = btn.dataset.catStatus || 'ALL';
      if (k in labels) btn.textContent = `${labels[k]} (${counts[k] ?? 0})`;
    });
  }

  _populateFlagDropdown() {
    if (!this.flagSelect) return;
    const set = new Set();
    for (const t of this.allTargets) {
      for (const f of (t.edgeCaseFlags || [])) set.add(String(f));
    }
    const sorted = Array.from(set).sort();
    const prevFlag = this.filters.flag;
    this.flagSelect.innerHTML = `<option value="ALL">EDGE FLAG: ALL (${sorted.length})</option>` +
      sorted.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
    if (prevFlag && prevFlag !== 'ALL' && set.has(prevFlag)) {
      this.flagSelect.value = prevFlag;
    } else {
      this.filters.flag = 'ALL';
      this.flagSelect.value = 'ALL';
    }
  }

  _enrichMeta(t) {
    const rid = String(t.runId || '').toLowerCase();
    const title = String(t.runTitle || '').toUpperCase();
    const isControl = rid.includes('toi270') || rid.includes('fp1158') || title.includes('CONTROL');
    const agent = t.agentCallsign || 'Gentle Zebra';
    const isMine = t.isMine !== undefined ? Boolean(t.isMine) : true;
    return { isControl, agent, isMine };
  }

  _getFiltered() {
    const { q, showMine, runKind, status, spectral, flag, veto, sort } = this.filters;
    let out = this.allTargets.filter((t) => {
      const meta = this._enrichMeta(t);
      if (!showMine && meta.isMine) return false;
      if (runKind === 'BLIND' && meta.isControl) return false;
      if (runKind === 'CONTROL' && !meta.isControl) return false;

      if (q) {
        const hay = `${t.ticId} ${t.label} ${t.runTitle} ${meta.agent} ${meta.isControl ? 'control benchmark' : 'blind hunt'} ${(t.edgeCaseFlags || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (status !== 'ALL' && String(t.status || '').toUpperCase() !== status) return false;
      if (spectral !== 'ALL') {
        const sp = inferSpectralClass(t.teff, t.spectralClass).toUpperCase();
        if (spectral === 'M' && !sp.startsWith('M')) return false;
        if (spectral === 'K' && !sp.startsWith('K')) return false;
      }
      if (flag !== 'ALL' && !(t.edgeCaseFlags || []).includes(flag)) return false;
      if (veto !== 'ALL') {
        const pv = String(t.primaryVeto || '').toUpperCase();
        const st = String(t.status || '').toUpperCase();
        if (veto === 'CANDIDATE' || veto === 'PROMISING' || veto === 'MARGINAL' || veto === 'NULL') {
          if (st !== veto) return false;
        } else if (!pv.includes(veto)) {
          return false;
        }
      }
      return true;
    });

    const numVal = (v, def = -1e9) => (safeNum(v, null) !== null ? Number(v) : def);
    const ascVal = (v, def = 1e9) => (safeNum(v, null) !== null ? Number(v) : def);
    out = out.slice().sort((a, b) => {
      switch (sort) {
        case 'sde': return numVal(b.sde) - numVal(a.sde);
        case 'depth': return numVal(b.depthPpm) - numVal(a.depthPpm);
        case 'radius': return ascVal(a.radiusRsun) - ascVal(b.radiusRsun);
        case 'dist': return ascVal(a.distPc) - ascVal(b.distPc);
        case 'tmag': return ascVal(a.tmag) - ascVal(b.tmag);
        case 'snr':
        default: return numVal(b.snr) - numVal(a.snr);
      }
    });
    return out;
  }

  render() {
    const filtered = this._getFiltered();
    if (this.countEl) {
      const isLocal = this.store.isLocalMode();
      let suffix = 'PUBLIC ARCHIVE';
      if (isLocal) {
        const localOnlyCount = this.allTargets.reduce((acc, t) => acc + (this.store.isLocalOnlyRun(t.runId) ? 1 : 0), 0);
        suffix = localOnlyCount > 0
          ? `LOCAL (${localOnlyCount} UNPUBLISHED)`
          : 'LOCAL DATA';
      }
      this.countEl.textContent = `SHOWING ${filtered.length} / ${this.allTargets.length} REAL TESS TARGETS · ${suffix}`;
    }
    this._renderHrDiagram(filtered);
    this._renderAllSky(filtered);
    this._renderVetoBreakdown(this.allTargets);
    this._renderTable(filtered);
  }

  _renderHrDiagram(targets) {
    const res = setupHiDPICanvas(this.hrCanvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const padL = 34;
    const padR = 10;
    const padT = 12;
    const padB = 20;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);

    // Inverted Teff axis: 5500K (left) -> 2800K (right)
    const tLeft = 5500;
    const tRight = 2800;
    const rMin = 0.10;
    const rMax = 1.05;

    const mapX = (teff) => padL + ((tLeft - clamp(teff, tRight, tLeft)) / (tLeft - tRight)) * plotW;
    const mapY = (rad) => padT + ((rMax - clamp(rad, rMin, rMax)) / (rMax - rMin)) * plotH;

    // Grid
    ctx.strokeStyle = COLORS.gridSoft;
    ctx.lineWidth = 0.75;
    for (const tv of [5000, 4500, 4000, 3500, 3000]) {
      const x = mapX(tv);
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + plotH); ctx.stroke();
    }
    for (const rv of [0.2, 0.4, 0.6, 0.8, 1.0]) {
      const y = mapY(rv);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    }

    // Spectral boundary dashed divider (M/K around 3900K)
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(255, 176, 0, 0.4)';
    const xMk = mapX(3900);
    ctx.beginPath(); ctx.moveTo(xMk, padT); ctx.lineTo(xMk, padT + plotH); ctx.stroke();
    ctx.restore();

    this._hrHits = [];
    for (const t of targets) {
      const teff = safeNum(t.teff, null);
      const rad = safeNum(t.radiusRsun, null);
      if (teff === null || rad === null) continue;
      const x = mapX(teff);
      const y = mapY(rad);
      const col = statusColor(t.status);
      const sz = ['CANDIDATE', 'PROMISING', 'MARGINAL'].includes(String(t.status || '').toUpperCase()) ? 4.2 : 3.0;
      ctx.fillStyle = col;
      ctx.fillRect(x - sz * 0.5, y - sz * 0.5, sz, sz);
      if (t.hasDeepVet) {
        ctx.strokeStyle = COLORS.cyan;
        ctx.lineWidth = 1;
        ctx.strokeRect(x - 4, y - 4, 8, 8);
      }
      this._hrHits.push({ x, y, target: t });
    }

    // Axes
    ctx.fillStyle = COLORS.muted;
    ctx.font = '8px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    for (const rv of [0.2, 0.6, 1.0]) {
      ctx.fillText(`${rv.toFixed(1)}`, padL - 4, mapY(rv) + 3);
    }
    ctx.textAlign = 'center';
    for (const tv of [5000, 4000, 3000]) {
      ctx.fillText(`${tv}K`, mapX(tv), h - 5);
    }
    ctx.fillStyle = COLORS.dim;
    ctx.textAlign = 'left';
    ctx.fillText('K-DWARFS', padL + 4, padT + 9);
    ctx.fillText('M-DWARFS', xMk + 4, padT + 9);
  }

  _renderAllSky(targets) {
    const res = setupHiDPICanvas(this.skyCanvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.52;
    const rx = Math.max(20, w * 0.45);
    const ry = Math.max(16, h * 0.42);

    ctx.fillStyle = '#070B12';
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(27,38,56,0.65)';
    ctx.beginPath();
    ctx.moveTo(cx - rx, cy); ctx.lineTo(cx + rx, cy);
    ctx.moveTo(cx, cy - ry); ctx.lineTo(cx, cy + ry);
    ctx.stroke();

    this._skyHits = [];
    for (const t of targets) {
      const ra = safeNum(t.raDeg, null);
      const dec = safeNum(t.decDeg, null);
      if (ra === null || dec === null) continue;
      const lon = (((180 - ra) % 360) + 540) % 360 - 180;
      const latRad = (clamp(dec, -89.5, 89.5) * Math.PI) / 180;
      const x = cx + (lon / 180) * Math.cos(latRad) * rx;
      const y = cy - Math.sin(latRad) * ry;
      const col = statusColor(t.status);
      const sz = ['CANDIDATE', 'PROMISING', 'MARGINAL'].includes(String(t.status || '').toUpperCase()) ? 4.5 : 3.2;
      ctx.fillStyle = col;
      ctx.fillRect(x - sz * 0.5, y - sz * 0.5, sz, sz);
      this._skyHits.push({ x, y, target: t });
    }

    ctx.fillStyle = COLORS.dim;
    ctx.font = '8px "JetBrains Mono", monospace';
    ctx.fillText(`MOLLWEIDE ALL-SKY · ${this._skyHits.length} STARS`, 6, h - 5);
  }

  _renderVetoBreakdown(targets) {
    if (!this.vetoBarsEl) return;
    const buckets = [
      { key: 'CANDIDATE', label: 'CANDIDATE', color: COLORS.green, count: 0 },
      { key: 'PROMISING', label: 'PROMISING', color: COLORS.green, count: 0 },
      { key: 'MARGINAL', label: 'MARGINAL', color: COLORS.amber, count: 0 },
      { key: 'OE', label: 'ODD/EVEN FAIL', color: COLORS.red, count: 0 },
      { key: 'SEC', label: 'SECONDARY FAIL', color: COLORS.red, count: 0 },
      { key: 'FLAT', label: 'OOT FLAT FAIL', color: COLORS.red, count: 0 },
      { key: 'SAP', label: 'SAP/PDC FAIL', color: COLORS.red, count: 0 },
      { key: 'HOLDOUT', label: 'HOLDOUT FAIL', color: COLORS.amber, count: 0 },
      { key: 'NULL', label: 'CLEAN NULL', color: COLORS.muted, count: 0 },
    ];

    for (const t of targets) {
      const st = String(t.status || '').toUpperCase();
      const pv = String(t.primaryVeto || '').toUpperCase();
      if (st === 'CANDIDATE') buckets[0].count++;
      else if (st === 'PROMISING') buckets[1].count++;
      else if (st === 'MARGINAL') buckets[2].count++;
      else if (pv.includes('HOLDOUT')) buckets[7].count++;
      else if (pv.includes('OE') || pv.includes('ODD')) buckets[3].count++;
      else if (pv.includes('SEC')) buckets[4].count++;
      else if (pv.includes('FLAT')) buckets[5].count++;
      else if (pv.includes('SAP')) buckets[6].count++;
      else if (st === 'NULL') buckets[8].count++;
    }

    const maxC = Math.max(1, ...buckets.map((b) => b.count));
    this.vetoBarsEl.innerHTML = buckets.map((b) => {
      const pct = Math.round((b.count / maxC) * 100);
      const isAct = this.filters.veto === b.key;
      return `
        <button type="button" class="veto-bar-row${isAct ? ' active' : ''}" data-veto-key="${b.key}">
          <span class="vb-lbl">${b.label}</span>
          <span class="vb-track"><span class="vb-fill" style="width:${pct}%;background:${b.color}"></span></span>
          <span class="vb-cnt">${b.count}</span>
        </button>`;
    }).join('');

    this.vetoBarsEl.querySelectorAll('button[data-veto-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.vetoKey;
        this.filters.veto = this.filters.veto === k ? 'ALL' : k;
        this.filters.status = 'ALL';
        this.statusPillsEl?.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.catStatus === 'ALL'));
        this.render();
      });
    });
  }

  _renderTable(targets) {
    if (!this.tableBodyEl) return;
    if (!targets.length) {
      const msg = !this.filters.showMine
        ? 'Your own discoveries (Gentle Zebra) are currently hidden. Click "MY DISCOVERIES: OFF" above to show them.'
        : 'No targets match active filters.';
      this.tableBodyEl.innerHTML = `<tr><td colspan="13" class="muted" style="padding:12px">${msg}</td></tr>`;
      return;
    }

    this.tableBodyEl.innerHTML = targets.map((t) => {
      const sp = inferSpectralClass(t.teff, t.spectralClass);
      const stCls = statusCssClass(t.status);
      const meta = this._enrichMeta(t);
      const flags = (t.edgeCaseFlags || []).slice(0, 2).map((f) => `<span class="edge-flag-pill">${escapeHtml(f)}</span>`).join(' ');
      const isLocalOnly = this.store.isLocalOnlyRun(t.runId);
      const localTag = isLocalOnly
        ? '<span class="chip chip-local" title="Saved locally only — not yet published to Motive public archive">LOCAL</span> '
        : '';
      const dvTag = t.hasTpf ? '<span class="chip chip-cyan">TPF</span> ' : (t.hasDeepVet ? '<span class="chip chip-amber">DV</span> ' : '');
      const kindTag = meta.isControl
        ? '<span class="chip chip-amber" title="Known NASA benchmark control target">CTRL</span>'
        : '<span class="chip chip-green" title="Blind uncatalogued search target">BLIND</span>';
      const mineTag = meta.isMine ? '<span class="chip" title="Scanned by your agent (Gentle Zebra / anton)">YOU</span>' : '';
      const shareLabel = isLocalOnly ? 'LOCAL' : 'LINK';
      const shareTitle = isLocalOnly
        ? `Copy local-only link for ${t.label} (works locally while exo_console.py is running; publish/push to share publicly)`
        : `Copy direct shareable URL for ${t.label}`;
      return `
        <tr data-open-run="${escapeHtml(t.runId)}" data-open-tic="${escapeHtml(t.ticId)}">
          <td style="color:${COLORS.cyan};font-weight:700">${escapeHtml(t.ticId)}</td>
          <td>${localTag}${dvTag}${escapeHtml(t.label)}</td>
          <td style="white-space:nowrap">${escapeHtml(meta.agent)} ${mineTag} ${kindTag}</td>
          <td>${escapeHtml(sp)}</td>
          <td>${fmtNum(t.teff, 0)}</td>
          <td>${fmtNum(t.radiusRsun, 3)}</td>
          <td>${fmtNum(t.distPc, 1)}</td>
          <td>${fmtNum(t.tmag, 2)}</td>
          <td>${fmtNum(t.periodDays, 3)}</td>
          <td>${fmtPpm(t.depthPpm)}</td>
          <td><b>${fmtNum(t.snr, 1)}</b></td>
          <td>${fmtNum(t.sde, 1)}</td>
          <td>
            <span class="ledger-status-tag ${stCls}">${escapeHtml(shortStatus(t.status))}</span>
            ${flags}
            <button type="button" class="mini-btn cat-share-btn" data-share-run="${escapeHtml(t.runId)}" data-share-tic="${escapeHtml(t.ticId)}" data-share-local="${isLocalOnly ? '1' : '0'}" title="${escapeHtml(shareTitle)}">${shareLabel}</button>
          </td>
        </tr>`;
    }).join('');

    this.tableBodyEl.querySelectorAll('button[data-share-tic]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const runId = btn.dataset.shareRun;
        const ticId = btn.dataset.shareTic;
        const isLocalOnly = btn.dataset.shareLocal === '1';
        const url = this.buildShareUrl
          ? this.buildShareUrl({ runId, ticId })
          : `${window.location.origin}${window.location.pathname}?${isLocalOnly ? 'source=local&' : ''}run=${encodeURIComponent(runId)}&tic=${encodeURIComponent(ticId)}`;
        const ok = await copyToClipboard(url);
        if (ok) {
          btn.textContent = isLocalOnly ? 'LOCAL ✓' : 'COPIED ✓';
          btn.classList.add('is-copied');
          setTimeout(() => {
            btn.textContent = isLocalOnly ? 'LOCAL' : 'LINK';
            btn.classList.remove('is-copied');
          }, 1500);
        }
      });
    });

    this.tableBodyEl.querySelectorAll('tr[data-open-tic]').forEach((tr) => {
      tr.addEventListener('click', () => {
        this.onOpenTarget(tr.dataset.openRun, tr.dataset.openTic);
      });
    });
  }
}
