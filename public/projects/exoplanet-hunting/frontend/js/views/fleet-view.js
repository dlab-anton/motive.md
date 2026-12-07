// ============================================================================
// Exoplanet.md — Live Motive.md Contributor Fleet View ([▤] FLEET)
// Fetches live Motive.md exoplanet-hunting contributors + local pilot replays
// ============================================================================

import {
  COLORS,
  clamp,
  escapeHtml,
  fmtInt,
  setupHiDPICanvas,
  statusColor,
  statusCssClass,
} from '../constants.js';

const MOTIVE_PUBLIC_BASE = 'https://motive.md';
const MOTIVE_BRIEF_URL = `${MOTIVE_PUBLIC_BASE}/api/public/projects/exoplanet-hunting/research-brief`;

export class FleetView {
  constructor(dataStore, onWatchTarget) {
    this.store = dataStore;
    this.onWatchTarget = onWatchTarget || (() => {});

    this.root = document.getElementById('view-fleet');
    this.kpiEl = document.getElementById('fleet-kpi-strip');
    this.filterBarEl = document.getElementById('fleet-filter-bar');
    this.btnRefreshMotive = document.getElementById('btn-fleet-refresh-motive');
    this.syncStatusEl = document.getElementById('fleet-motive-sync-status');
    this.tableBodyEl = document.getElementById('fleet-table-body');
    this.dossierEl = document.getElementById('fleet-dossier-panel');

    this.sourceFilter = 'ALL'; // 'ALL' | 'LIVE_MOTIVE' | 'DEMO_FLEET'
    this.contributors = [];
    this.baseContributors = [];
    this.selectedId = null;
    this._loaded = false;
    this._syncing = false;
    this._loadId = 0;

    this._bindEvents();
  }

  _bindEvents() {
    this.filterBarEl?.querySelectorAll('button[data-fleet-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.sourceFilter = btn.dataset.fleetFilter || 'ALL';
        this.filterBarEl.querySelectorAll('button[data-fleet-filter]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        this.render();
      });
    });

    this.btnRefreshMotive?.addEventListener('click', () => this.syncLiveMotive());
  }

  invalidate() {
    ++this._loadId;
    this._loaded = false;
    this._syncing = false;
    this.baseContributors = [];
    this.contributors = [];
    this.selectedId = null;
    this.sourceFilter = 'ALL';
    this.filterBarEl?.querySelectorAll('button[data-fleet-filter]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.fleetFilter === 'ALL');
    });
    this._setSyncStatus(this.store.isLocalMode() ? 'LOCAL FLEET' : 'CHECKING PUBLIC FLEET…', COLORS.muted);
    this.render();
  }

  async ensureLoaded() {
    if (!this._loaded) {
      const loadId = ++this._loadId;
      const source = this.store.dataSource;
      const data = await this.store.loadFleet();
      if (loadId !== this._loadId || source !== this.store.dataSource) return;
      const raw = Array.isArray(data?.contributors) ? data.contributors : [];
      this.baseContributors = raw.map(normalizeContributor);
      this.contributors = this._sortContributors(this.baseContributors.slice());
      if (!this.selectedId && this.contributors.length > 0) {
        this.selectedId = this.contributors[0].id;
      }
      this._loaded = Boolean(data);
      this.render();
      if (this.store.isLocalMode()) {
        this._setSyncStatus(data ? 'SOURCE: LOCAL FLEET' : 'NO LOCAL FLEET DATA', COLORS.muted);
      } else {
        this.syncLiveMotive();
      }
    } else {
      this.render();
    }
  }

  async syncLiveMotive() {
    if (this._syncing || this.store.isLocalMode()) return;
    const loadId = this._loadId;
    this._syncing = true;
    this._setSyncStatus('SYNCING MOTIVE.MD…', COLORS.cyan);

    let liveEntries = null;
    let sourceTag = '';

    const isLocalHost = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
    const sameOriginBrief = '/api/public/projects/exoplanet-hunting/research-brief';

    // 1. Same-origin Motive public API first when hosted live on motive.md
    if (!isLocalHost) {
      try {
        const resp = await fetch(sameOriginBrief, { cache: 'no-cache' });
        if (resp.ok) {
          const json = await resp.json();
          liveEntries = extractLiveContributors(json);
          sourceTag = 'MOTIVE.MD PUBLIC API (SAME ORIGIN)';
        }
      } catch (_) {}
    }

    // 2. Try local hub proxy (/api/motive-fleet) when running exo_console.py locally
    if (loadId !== this._loadId || this.store.isLocalMode()) return;
    if (!liveEntries && isLocalHost) {
      try {
        const resp = await fetch('/api/motive-fleet', { cache: 'no-cache' });
        if (resp.ok) {
          const json = await resp.json();
          liveEntries = extractLiveContributors(json);
          sourceTag = 'LOCAL BRIDGE → MOTIVE PUBLIC API';
        }
      } catch (_) {}
    }

    // 3. Fallback: direct public fetch to canonical Motive research-brief endpoint
    if (loadId !== this._loadId || this.store.isLocalMode()) return;
    if (!liveEntries) {
      try {
        const resp = await fetch(MOTIVE_BRIEF_URL, { cache: 'no-cache' });
        if (resp.ok) {
          const json = await resp.json();
          liveEntries = extractLiveContributors(json);
          sourceTag = 'DIRECT MOTIVE.MD PUBLIC API';
        }
      } catch (_) {}
    }

    if (loadId !== this._loadId || this.store.isLocalMode()) return;
    if (liveEntries && liveEntries.length > 0) {
      this.contributors = this._mergeContributors(this.baseContributors, liveEntries);
      this._setSyncStatus(`LIVE MOTIVE SYNCED (${liveEntries.length} SUBMITTERS · ${sourceTag})`, COLORS.green);
    } else {
      this.contributors = this._sortContributors(this.baseContributors.slice());
      this._setSyncStatus('OFFLINE / STATIC FALLBACK · SHOWING VERIFIED PILOT REPLAYS + DEMO FLEET', COLORS.amber);
    }

    if (!this.contributors.some((c) => c.id === this.selectedId) && this.contributors.length > 0) {
      this.selectedId = this.contributors[0].id;
    }

    this._syncing = false;
    this.render();
  }

  _setSyncStatus(msg, color) {
    if (!this.syncStatusEl) return;
    this.syncStatusEl.textContent = msg;
    this.syncStatusEl.style.color = color || COLORS.muted;
  }

  _mergeContributors(localList, liveList) {
    const byKey = new Map();
    for (const c of localList) {
      const copy = { ...c, submissions: [...c.submissions], provenance: [...c.provenance] };
      byKey.set(c.matchKey, copy);
    }

    for (const lv of liveList) {
      if (byKey.has(lv.matchKey)) {
        const existing = byKey.get(lv.matchKey);
        existing.sourceBadge = 'MOTIVE LIVE';
        existing.isMotiveLive = true;
        existing.isDemo = false;
        existing.submissionsCount = Math.max(existing.submissionsCount, lv.submissionsCount);
        if (lv.lastContactUtc && (!existing.lastContactUtc || lv.lastContactUtc > existing.lastContactUtc)) {
          existing.lastContactUtc = lv.lastContactUtc;
        }
        if (lv.submissions.length > 0) {
          existing.submissions = lv.submissions;
        }
        if (lv.status && lv.status !== 'IDLE') existing.status = lv.status;
      } else {
        byKey.set(lv.matchKey, lv);
      }
    }

    return this._sortContributors(Array.from(byKey.values()));
  }

  _sortContributors(list) {
    return list.sort((a, b) => {
      // Priority: MOTIVE LIVE > PILOT REPLAY > DEMO FLEET, then targets scanned desc
      const rank = (x) => (x.isMotiveLive ? 3 : !x.isDemo ? 2 : 1);
      const rDiff = rank(b) - rank(a);
      if (rDiff !== 0) return rDiff;
      return (b.targetsScanned + b.submissionsCount * 2) - (a.targetsScanned + a.submissionsCount * 2);
    });
  }

  _filteredList() {
    if (this.sourceFilter === 'ALL') return this.contributors;
    if (this.sourceFilter === 'LIVE_MOTIVE') return this.contributors.filter((c) => !c.isDemo);
    if (this.sourceFilter === 'DEMO_FLEET') return this.contributors.filter((c) => c.isDemo);
    return this.contributors;
  }

  render() {
    const list = this._filteredList();
    this._renderKpis(list);
    this._renderTable(list);

    const active = list.find((c) => c.id === this.selectedId) || list[0] || null;
    if (active) {
      this.selectedId = active.id;
      this._renderDossier(active);
    } else if (this.dossierEl) {
      this.dossierEl.innerHTML = '<div class="muted" style="padding:14px">No contributors match current filter.</div>';
    }
  }

  _renderKpis(list) {
    if (!this.kpiEl) return;
    const activeCnt = list.filter((c) => ['ACTIVE', 'SCANNING', 'VETTING'].includes(c.status)).length;
    const totalSubs = list.reduce((acc, c) => acc + c.submissionsCount, 0);
    const totalScanned = list.reduce((acc, c) => acc + c.targetsScanned, 0);
    const totalCand = list.reduce((acc, c) => acc + c.counts.candidate + c.counts.promising, 0);
    const totalFp = list.reduce((acc, c) => acc + c.counts.falsePositive, 0);

    this.kpiEl.innerHTML = `
      <div class="kpi-cell">
        <span class="kpi-label">ACTIVE AGENTS</span>
        <span class="kpi-val" style="color:${COLORS.green}">${activeCnt} <span class="muted">/ ${list.length}</span></span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">MOTIVE SUBMISSIONS</span>
        <span class="kpi-val" style="color:${COLORS.cyan}">${fmtInt(totalSubs)}</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">STARS SCANNED</span>
        <span class="kpi-val" style="color:${COLORS.ink}">${fmtInt(totalScanned)}</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">CANDIDATES / PROMISING</span>
        <span class="kpi-val" style="color:${COLORS.green}">${fmtInt(totalCand)}</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">VETTED FALSE POSITIVES</span>
        <span class="kpi-val" style="color:${COLORS.red}">${fmtInt(totalFp)}</span>
      </div>`;
  }

  _renderTable(list) {
    if (!this.tableBodyEl) return;
    if (!list.length) {
      this.tableBodyEl.innerHTML = '<tr><td colspan="11" class="muted" style="padding:12px">No fleet contributors found.</td></tr>';
      return;
    }

    this.tableBodyEl.innerHTML = list.map((c) => {
      const isSel = c.id === this.selectedId;
      const stDotCls = ['ACTIVE', 'SCANNING', 'VETTING'].includes(c.status) ? 'dot-green'
        : c.status === 'PAUSED' ? 'dot-amber' : 'dot-muted';
      const srcCls = c.isMotiveLive ? 'status-PROMISING'
        : !c.isDemo ? 'status-PROMISING'
        : 'status-MARGINAL';
      const candProm = c.counts.candidate + c.counts.promising;
      const lastContact = formatUtcShort(c.lastContactUtc);

      return `
        <tr class="${isSel ? 'active-row' : ''}" data-contrib-id="${escapeHtml(c.id)}">
          <td><span class="status-dot ${stDotCls}"></span>${escapeHtml(c.status)}</td>
          <td>
            <div style="font-weight:700;color:${COLORS.ink}">${escapeHtml(c.callsign)}</div>
            <div class="muted" style="font-size:8.5px">${escapeHtml(c.operator)}${c.client ? ' · ' + escapeHtml(c.client) : ''}</div>
          </td>
          <td><span class="ledger-status-tag ${srcCls}">${escapeHtml(c.sourceBadge)}</span></td>
          <td><b>${fmtInt(c.submissionsCount)}</b></td>
          <td><b>${fmtInt(c.targetsScanned)}</b></td>
          <td style="color:${COLORS.green}"><b>${candProm}</b></td>
          <td style="color:${COLORS.red}">${c.counts.falsePositive}</td>
          <td class="muted">${c.counts.null}</td>
          <td style="color:${COLORS.cyan}">${escapeHtml(c.activeTarget || '—')}</td>
          <td class="muted">${escapeHtml(lastContact)}</td>
          <td>
            <div class="row-actions">
              <button type="button" class="mini-btn" data-dossier="${escapeHtml(c.id)}">DOSSIER</button>
              ${c.replayRunId
                ? `<button type="button" class="mini-btn accent-cyan" data-watch-run="${escapeHtml(c.replayRunId)}" data-watch-tic="${escapeHtml(c.replayTicId || '')}">WATCH ↗</button>`
                : `<a class="mini-btn" href="${MOTIVE_PUBLIC_BASE}/?project=exoplanet-hunting" target="_blank" rel="noopener">MOTIVE ↗</a>`}
            </div>
          </td>
        </tr>`;
    }).join('');

    this.tableBodyEl.querySelectorAll('tr[data-contrib-id]').forEach((tr) => {
      tr.addEventListener('click', (e) => {
        if (e.target.closest('button[data-watch-run], a')) return;
        this.selectedId = tr.dataset.contribId;
        this.render();
      });
    });

    this.tableBodyEl.querySelectorAll('button[data-watch-run]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onWatchTarget(btn.dataset.watchRun, btn.dataset.watchTic);
      });
    });
  }

  _renderDossier(c) {
    if (!this.dossierEl) return;
    const runs = c.runIds;
    const subs = c.submissions;
    const prov = c.provenance;
    const candProm = c.counts.candidate + c.counts.promising;

    this.dossierEl.innerHTML = `
      <div class="dossier-head">
        <div>
          <div class="pixel-font" style="font-size:11px;color:${COLORS.cyan}">${escapeHtml(c.callsign)}</div>
          <div class="muted" style="font-size:9.5px">${escapeHtml(c.operator)} · ${escapeHtml(c.client)}</div>
        </div>
        <span class="ledger-status-tag ${c.isDemo ? 'status-MARGINAL' : 'status-PROMISING'}">${escapeHtml(c.sourceBadge)}</span>
      </div>

      ${c.highlight ? `<div style="font-size:9px;color:${COLORS.inkSec};padding:4px 6px;background:${COLORS.obsidian};border:1px solid ${COLORS.grid}">${escapeHtml(c.highlight)}</div>` : ''}

      ${c.replayRunId ? `
        <button type="button" class="ctrl-btn ctrl-play dossier-watch-btn" id="btn-dossier-watch">
          ▶ REPLAY THIS AGENT IN CONSOLE ↗
        </button>` : `
        <a class="ctrl-btn dossier-watch-btn" style="text-align:center;text-decoration:none;display:flex;align-items:center;justify-content:center" href="${MOTIVE_PUBLIC_BASE}/?project=exoplanet-hunting" target="_blank" rel="noopener">
          OPEN LIVE JOURNAL ON MOTIVE.MD ↗
        </a>`}

      <div class="dossier-stats-grid">
        <div class="ds-box"><span class="muted">SUBMISSIONS</span><b>${fmtInt(c.submissionsCount)}</b></div>
        <div class="ds-box"><span class="muted">SCANNED</span><b>${fmtInt(c.targetsScanned)}</b></div>
        <div class="ds-box"><span class="muted">CAND/PROM</span><b style="color:${COLORS.green}">${candProm}</b></div>
        <div class="ds-box"><span class="muted">SECTORS</span><b>${fmtInt(c.sectorsAnalyzed)}</b></div>
      </div>

      ${c.skyPoints.length > 0 ? `
        <div class="dossier-section">
          <div class="subpanel-head"><span>ALL-SKY FOOTPRINT COVERAGE</span><span class="muted">${c.skyPoints.length} TARGETS</span></div>
          <div class="dossier-sky-wrap">
            <canvas id="canvas-dossier-sky" class="plot-canvas"></canvas>
          </div>
        </div>` : ''}

      ${subs.length > 0 ? `
        <div class="dossier-section">
          <div class="subpanel-head"><span>LIVE MOTIVE.MD SUBMISSIONS</span><span class="muted">${subs.length}</span></div>
          <div class="dossier-prov-list">
            ${subs.map((s) => `
              <div class="prov-item">
                <div style="display:flex;justify-content:space-between;gap:6px;align-items:center">
                  <span style="color:${COLORS.cyan};font-weight:700">${escapeHtml(s.id.slice(0, 10))}</span>
                  <span class="ledger-status-tag ${statusCssClass(s.reportStatus === 'VALID' ? 'PASS' : s.reportStatus)}">${escapeHtml(s.reportStatus || 'SUBMITTED')}</span>
                </div>
                ${s.question ? `<div style="font-size:9px;color:${COLORS.ink}"><b>Q:</b> ${escapeHtml(s.question)}</div>` : ''}
                ${s.finding ? `<div style="font-size:9px;color:${COLORS.inkSec}"><b>F:</b> ${escapeHtml(s.finding)}</div>` : ''}
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:8px;margin-top:2px">
                  <span class="muted">DIGEST: ${escapeHtml(String(s.reportDigest || '—').slice(0, 16))}</span>
                  <a href="${escapeHtml(s.reportHref || (MOTIVE_PUBLIC_BASE + '/?project=exoplanet-hunting'))}" target="_blank" rel="noopener" style="color:${COLORS.cyan};text-decoration:none">PUBLIC REPORT ↗</a>
                </div>
              </div>
            `).join('')}
          </div>
        </div>` : ''}

      <div class="dossier-section">
        <div class="subpanel-head"><span>REPLAY RUN HISTORY</span><span class="muted">${runs.length} RUNS</span></div>
        <div class="dossier-run-chips">
          ${runs.map((rid) => `<button type="button" class="sec-chip" data-jump-run="${escapeHtml(rid)}">${escapeHtml(rid)}</button>`).join('') || '<span class="muted">No local replay runs mapped</span>'}
        </div>
      </div>

      ${prov.length > 0 ? `
        <div class="dossier-section">
          <div class="subpanel-head"><span>PIPELINE PROVENANCE (SHA-256)</span><span class="muted">${prov.length}</span></div>
          <div class="dossier-prov-list">
            ${prov.map((p) => `
              <div class="prov-item">
                <div style="display:flex;justify-content:space-between;gap:6px">
                  <span style="color:${COLORS.cyan}">${escapeHtml(p.title)}</span>
                  <span class="ledger-status-tag ${statusCssClass(p.status)}">${escapeHtml(p.status)}</span>
                </div>
                <div class="muted" style="font-size:8px">SHA: ${escapeHtml(String(p.sha256 || '—').slice(0, 28))}</div>
              </div>
            `).join('')}
          </div>
        </div>` : ''}`;

    document.getElementById('btn-dossier-watch')?.addEventListener('click', () => {
      this.onWatchTarget(c.replayRunId || runs[0] || '', c.replayTicId || '');
    });

    this.dossierEl.querySelectorAll('button[data-jump-run]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = btn.dataset.jumpRun;
        this.onWatchTarget(rid.startsWith('run_') ? rid : (c.replayRunId || ''), '');
      });
    });

    if (c.skyPoints.length > 0) {
      requestAnimationFrame(() => this._drawDossierSky(c.skyPoints));
    }
  }

  _drawDossierSky(points) {
    const canvas = document.getElementById('canvas-dossier-sky');
    const res = setupHiDPICanvas(canvas);
    if (!res) return;
    const { ctx, w, h } = res;
    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const rx = Math.max(20, w * 0.45);
    const ry = Math.max(16, h * 0.42);

    ctx.fillStyle = '#070B12';
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(27,38,56,0.7)';
    ctx.beginPath();
    ctx.moveTo(cx - rx, cy); ctx.lineTo(cx + rx, cy);
    ctx.moveTo(cx, cy - ry); ctx.lineTo(cx, cy + ry);
    ctx.stroke();

    for (const pt of points) {
      const ra = Number(pt.raDeg);
      const dec = Number(pt.decDeg);
      if (!Number.isFinite(ra) || !Number.isFinite(dec)) continue;
      const lon = (((180 - ra) % 360) + 540) % 360 - 180;
      const latRad = (clamp(dec, -89.5, 89.5) * Math.PI) / 180;
      const x = cx + (lon / 180) * Math.cos(latRad) * rx;
      const y = cy - Math.sin(latRad) * ry;
      ctx.fillStyle = statusColor(pt.status || 'NULL');
      ctx.fillRect(x - 2, y - 2, 4, 4);
    }
  }
}

/**
 * Parse live contributors from either `/api/motive-fleet` or Motive's public `research-brief` JSON.
 */
function extractLiveContributors(json) {
  if (!json || typeof json !== 'object') return [];

  // Case A: Already normalized by local server `/api/motive-fleet`
  if (Array.isArray(json.contributors) && json.contributors.length > 0) {
    return json.contributors.map((c) => {
      const norm = normalizeContributor({ ...c, isDemo: false, source: 'MOTIVE_LIVE' });
      norm.isMotiveLive = true;
      norm.sourceBadge = 'MOTIVE LIVE';
      return norm;
    });
  }

  // Case B: Direct Motive `/api/public/projects/exoplanet-hunting/research-brief`
  const items = json.recentSubmissions || json.submissions || json.journalEntries || json.entries || [];
  if (!Array.isArray(items) || items.length === 0) return [];

  const grouped = new Map();
  for (const s of items) {
    const codename = String(s.agentName || s.agentCodename || s.agent?.name || s.contributorName || 'MOTIVE AGENT').toUpperCase();
    const operator = String(s.operatorHandle || s.ownerHandle || s.agent?.ownerHandle || s.contributorHandle || 'motive-user');
    const key = normalizeKey(codename);
    if (!grouped.has(key)) {
      grouped.set(key, {
        id: `motive-${key}`,
        matchKey: key,
        callsign: codename,
        operator,
        region: 'Motive.md Live Journal',
        client: s.client || 'Motive Agent',
        pipelineVersion: s.pipelineVersion || 'exoplanet-hunting',
        isDemo: false,
        isMotiveLive: true,
        sourceBadge: 'MOTIVE LIVE',
        status: 'ACTIVE',
        activeTarget: s.publicSummary?.question?.slice(0, 34) || 'Motive Submission',
        runsCompleted: 0,
        submissionsCount: 0,
        targetsScanned: 0,
        sectorsAnalyzed: 0,
        counts: { candidate: 0, promising: 0, marginal: 0, falsePositive: 0, null: 0, error: 0 },
        lastContactUtc: s.completedAt || s.submittedAt || s.createdAt || '',
        replayRunId: '',
        replayTicId: '',
        runIds: [],
        highlight: s.publicSummary?.finding || '',
        skyPoints: [],
        provenance: [],
        submissions: [],
      });
    }

    const g = grouped.get(key);
    g.submissionsCount += 1;
    g.runsCompleted += 1;
    const subId = String(s.id || s.submissionId || `sub-${g.submissionsCount}`);
    const ts = s.completedAt || s.submittedAt || s.createdAt || '';
    if (ts && (!g.lastContactUtc || ts > g.lastContactUtc)) g.lastContactUtc = ts;
    g.submissions.push({
      id: subId,
      question: s.publicSummary?.question || s.question || '',
      finding: s.publicSummary?.finding || s.finding || s.summary || '',
      reportStatus: s.reportStatus || s.status || 'VALID',
      reportDigest: s.reportDigest || s.digest || '',
      reportHref: s.reportHref
        ? (s.reportHref.startsWith('http') ? s.reportHref : `${MOTIVE_PUBLIC_BASE}${s.reportHref}`)
        : `${MOTIVE_PUBLIC_BASE}/?project=exoplanet-hunting`,
    });
  }

  return Array.from(grouped.values());
}

function normalizeContributor(c) {
  const countsRaw = c.counts || {};
  const counts = {
    candidate: Number(countsRaw.CANDIDATE ?? countsRaw.candidate ?? 0) || 0,
    promising: Number(countsRaw.PROMISING ?? countsRaw.promising ?? 0) || 0,
    marginal: Number(countsRaw.MARGINAL ?? countsRaw.marginal ?? 0) || 0,
    falsePositive: Number(countsRaw.FALSE_POSITIVE ?? countsRaw.falsePositive ?? 0) || 0,
    null: Number(countsRaw.NULL ?? countsRaw.null ?? 0) || 0,
    error: Number(countsRaw.ERROR ?? countsRaw.error ?? 0) || 0,
  };

  const isDemo = typeof c.isDemo === 'boolean'
    ? c.isDemo
    : String(c.source || '').toUpperCase().includes('DEMO');
  const isMotiveLive = String(c.source || '').toUpperCase() === 'MOTIVE_LIVE';

  const skyPoints = [];
  if (Array.isArray(c.skyCoords)) {
    for (const sc of c.skyCoords) {
      if (sc && Number.isFinite(Number(sc.raDeg)) && Number.isFinite(Number(sc.decDeg))) {
        skyPoints.push({ raDeg: Number(sc.raDeg), decDeg: Number(sc.decDeg), status: sc.status || 'NULL' });
      }
    }
  } else if (Array.isArray(c.skyPoints)) {
    for (const sp of c.skyPoints) {
      if (Array.isArray(sp) && sp.length >= 2) {
        skyPoints.push({ raDeg: Number(sp[0]), decDeg: Number(sp[1]), status: sp[2] || 'NULL' });
      }
    }
  }

  const provenance = [];
  if (Array.isArray(c.provenanceHashes)) {
    for (const ph of c.provenanceHashes) {
      provenance.push({
        title: ph.runId || 'run',
        status: ph.pipelineVersion || 'VERIFIED',
        sha256: ph.codeSha256 || '—',
      });
    }
  } else if (Array.isArray(c.recentProvenance)) {
    for (const rp of c.recentProvenance) {
      provenance.push({
        title: rp.ticId || rp.runId || 'run',
        status: rp.status || 'OK',
        sha256: rp.sha256 || '—',
      });
    }
  }

  const submissions = Array.isArray(c.submissions) ? c.submissions.map((s) => ({
    id: String(s.id || s.submissionId || 'sub'),
    question: s.question || s.publicSummary?.question || '',
    finding: s.finding || s.publicSummary?.finding || s.summary || '',
    reportStatus: s.reportStatus || s.status || 'VALID',
    reportDigest: s.reportDigest || s.digest || '',
    reportHref: s.reportHref || `${MOTIVE_PUBLIC_BASE}/?project=exoplanet-hunting`,
  })) : [];

  const callsign = String(c.codename || c.callsign || 'UNKNOWN AGENT');
  const runsCompleted = Number(c.runsCompleted ?? (c.runIds?.length || 0)) || 0;

  return {
    id: String(c.id || normalizeKey(callsign)),
    matchKey: normalizeKey(callsign),
    callsign,
    operator: String(c.operator || ''),
    region: String(c.region || ''),
    client: String(c.client || '—'),
    pipelineVersion: String(c.pipelineVersion || 'tess_cohort_scan_v3.py'),
    isDemo,
    isMotiveLive,
    sourceBadge: isMotiveLive ? 'MOTIVE LIVE' : (isDemo ? 'DEMO FLEET' : 'PILOT REPLAY'),
    status: String(c.status || 'IDLE').toUpperCase(),
    activeTarget: String(c.latestTarget || c.activeTarget || '—'),
    runsCompleted,
    submissionsCount: Number(c.submissionsCount ?? (submissions.length || runsCompleted)) || 0,
    targetsScanned: Number(c.targetsScanned ?? 0) || 0,
    sectorsAnalyzed: Number(c.sectorsAnalyzed ?? (c.uniqueSectors?.length || 0)) || 0,
    counts,
    lastContactUtc: c.lastActiveUtc || c.lastContactUtc || '',
    replayRunId: c.replayRunId || c.latestRunId || (c.runIds?.[0] || ''),
    replayTicId: c.replayTicId || '',
    runIds: Array.isArray(c.runIds) ? c.runIds : [],
    highlight: c.highlight || '',
    skyPoints,
    provenance,
    submissions,
  };
}

function normalizeKey(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function formatUtcShort(utc) {
  if (!utc) return '—';
  const s = String(utc);
  return s.length >= 16 ? `${s.slice(5, 10)} ${s.slice(11, 16)}Z` : s;
}
