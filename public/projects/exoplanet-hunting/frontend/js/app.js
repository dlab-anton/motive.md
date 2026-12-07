// ============================================================================
// Exoplanet.md v2 — Main Console & Multi-View Orchestrator (Native ES Modules)
// ============================================================================

import {
  PIPELINE_STAGES,
  copyToClipboard,
  escapeHtml,
  fmtNum,
  inferSpectralClass,
  statusColor,
  statusCssClass,
} from './constants.js';
import { ReplaySourceStore } from './replay-source-store.js';
import { ReplayEngine } from './replay-engine.js';
import { LiveSSEClient } from './live-sse.js';
import { SkyRadarPanel } from './panels/sky-radar.js';
import { Star3DStage } from './webgl-star3d.js';
import { OscilloscopePanel } from './panels/oscilloscope.js';
import { BlsWaterfallPanel } from './panels/bls-waterfall.js';
import { VettingMatrixPanel } from './panels/vetting-matrix.js';
import { PixelGaiaPanel } from './panels/pixel-gaia.js';
import { AgentTickerPanel } from './panels/agent-ticker.js';
import { EvidenceModal } from './evidence-modal.js';
import { HzDossierModal, SkyViewCinemaModal } from './hz-dossier.js';
import { AtmosLabModal } from './atmos-lab.js';
import { MissionEventRail } from './event-rail.js';
import { ContextPopoverEngine } from './context-popover.js';
import { TelemetrySfx } from './sfx.js';
import { HudFlashOverlay } from './hud-flash.js';
import { FleetView } from './views/fleet-view.js';
import { CatalogView } from './views/catalog-view.js';
import { BriefingView } from './views/briefing-view.js';

const VIEW_IDS = ['console', 'fleet', 'catalog', 'briefing'];
const IS_LOCAL_HOST = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(window.location.hostname);

class ExoplanetConsoleApp {
  constructor() {
    this.activeView = 'console';
    this.dataSource = 'PUBLIC'; // 'PUBLIC' | 'LOCAL'
    this.mode = 'REPLAY'; // Console feed: 'REPLAY' | 'LIVE'
    this._pinnedLocalReplay = false;
    this._localDataConnected = false;
    this._localPollTimer = null;
    this._sourceTask = null;
    this._sourceLoadId = 0;
    this._routeId = 0;
    this._localRefreshId = null;
    this._pendingLocalRoute = null;
    this.activeSectorIdx = 0;
    this.selectedPassIdx = null;
    this.lastTargetKey = '';
    this.lastStageIdx = -1;
    this.lastVerdictKey = '';
    this.maximizedPanelId = null;
    this._awaitingGotoKey = false;
    this._gotoTimer = null;

    this.store = new ReplaySourceStore();

    // 7 Live Console Instrument Panels
    this.skyPanel = new SkyRadarPanel(
      (secIdx) => {
        this.activeSectorIdx = secIdx;
      },
      (runId, ticId) => {
        if (this.mode === 'LIVE') {
          this.liveSse.setPaused(true);
          return;
        }
        this.replay.jumpToTarget(runId || this.replay.currentRun?.runId, ticId, PIPELINE_STAGES.length - 1, true);
      }
    );
    this.star3dPanel = new Star3DStage();
    this.oscPanel = new OscilloscopePanel((secIdx) => {
      this.activeSectorIdx = secIdx;
    });
    this.blsPanel = new BlsWaterfallPanel((passIdx) => {
      this.selectedPassIdx = passIdx;
    });
    this.vetPanel = new VettingMatrixPanel((bjd, sectorNum) => {
      // Clicking an individual transit cutout in Panel E highlights that epoch on Panel C
      const snap = this.getActiveSnapshot();
      const sectors = snap?.target?.sectors || [];
      if (sectorNum !== null && sectorNum !== undefined) {
        const idx = sectors.findIndex((s) => Number(s.sector) === Number(sectorNum));
        if (idx >= 0) this.activeSectorIdx = idx;
      }
      this.oscPanel.setHighlightEpoch(bjd);
    }, relative => this.store.resolveVettingFigureUrl(relative));
    this.pixelPanel = new PixelGaiaPanel();
    this.agentPanel = new AgentTickerPanel(this.store, (runId, ticId) => {
      if (this.mode === 'LIVE') {
        this.liveSse.setPaused(true);
        return;
      }
      this.replay.jumpToTarget(runId, ticId, PIPELINE_STAGES.length - 1, true);
    });

    // Engines
    this.replay = new ReplayEngine(this.store, {
      onStateChange: (snap, reason) => this._onReplayStateChange(snap, reason),
      onFrame: (snap, dt) => this._onFrame(snap, dt),
    });

    this.liveSse = new LiveSSEClient({
      onUpdate: (snap) => {
        if (this.dataSource !== 'LOCAL') return;
        if (!this._pinnedLocalReplay && this.liveSse.hasTelemetryEvents() && this.mode !== 'LIVE') {
          this._setConsoleFeed('LIVE');
        }
        if (this.mode === 'LIVE' && this.activeView === 'console') {
          this._renderSnapshot(snap, 16);
        }
      },
      onStatus: (st) => this._updateLiveIndicators(st),
      onCatalogChange: () => { void this._refreshLocalData(); },
    });

    // Modals & Drawers
    const getCtx = () => {
      const snap = this.getActiveSnapshot();
      return {
        run: snap?.run,
        target: snap?.target,
        selectedPassIdx: this.selectedPassIdx,
        activeSectorIdx: this.activeSectorIdx,
      };
    };

    this.evidenceModal = new EvidenceModal(getCtx);
    this.hzDossierModal = new HzDossierModal(getCtx, (opts) => this.buildShareUrl(opts));
    this.skyviewCinemaModal = new SkyViewCinemaModal(
      () => this.hzDossierModal.getViewContext(),
      (context) => this.hzDossierModal.open(context)
    );
    this.atmosLabModal = new AtmosLabModal(getCtx);
    this.contextPopovers = new ContextPopoverEngine();
    this.eventRail = new MissionEventRail({
      onOpenDossier: (ctx) => this.hzDossierModal.open(ctx),
      onJumpToTarget: (runId, ticId) => this.openInConsole(runId, ticId),
    });
    this.sfx = new TelemetrySfx();
    this.hudFlash = new HudFlashOverlay(this.sfx, () => this.hzDossierModal.open());

    // 3 Dedicated Multi-Page Views
    this.fleetView = new FleetView(this.store, (runId, ticId) => this.openInConsole(runId, ticId));
    this.catalogView = new CatalogView(
      this.store,
      (runId, ticId) => this.openInConsole(runId, ticId),
      (opts) => this.buildShareUrl(opts),
      {
        onRefreshLocal: () => this._refreshLocalData(),
      }
    );
    this.briefingView = new BriefingView(this.store, {
      onNavigate: (v) => this.setView(v),
      onJumpMission: (runId, ticId) => this.openInConsole(runId, ticId),
    });

    this._suppressUrlSync = false;

    this._cacheDom();
    this._buildStageScrubber();
    this._bindControls();
    this._bindRail();
    this._bindKeyboard();
    this._initMobileDefault();
  }

  _cacheDom() {
    this.elLeftRail = document.getElementById('left-rail');
    this.elConsoleShell = document.getElementById('console-shell');
    this.elConsoleEmpty = document.getElementById('console-source-empty');
    this.btnRailToggle = document.getElementById('btn-rail-toggle');
    this.elRailGlyph = document.getElementById('rail-toggle-glyph');

    this.elTopBar = document.getElementById('top-bar');
    this.elDataPlaneBadge = document.getElementById('data-plane-badge');
    this.elHudModeTag = document.getElementById('hud-mode-tag');
    this.elUtcClock = document.getElementById('mission-utc-clock');
    this.elGlobalLed = document.getElementById('global-status-led');
    this.elNotice = document.getElementById('global-notice');
    this.elHudTic = document.getElementById('hud-tic');
    this.elHudSpectral = document.getElementById('hud-spectral');
    this.elHudTeff = document.getElementById('hud-teff');
    this.elHudRad = document.getElementById('hud-rad');
    this.elHudDist = document.getElementById('hud-dist');
    this.elHudStatus = document.getElementById('hud-status');

    this.btnModeReplay = document.getElementById('btn-mode-replay');
    this.btnModeLive = document.getElementById('btn-mode-live');
    this.elLiveDot = document.getElementById('live-sse-dot');
    this.elLiveBehindPill = document.getElementById('live-behind-pill');
    this.elLiveBehindText = document.getElementById('live-behind-text');
    this.btnLiveCatchup = document.getElementById('btn-live-catchup');

    this.elRunSelector = document.getElementById('run-selector');
    this.btnShareReplay = document.getElementById('btn-share-replay');
    this.btnRestart = document.getElementById('btn-restart');
    this.btnStepBack = document.getElementById('btn-step-back');
    this.btnPlayPause = document.getElementById('btn-play-pause');
    this.btnStepFwd = document.getElementById('btn-step-fwd');
    this.elSpeedGroup = document.getElementById('speed-group');
    this.elMissionCounter = document.getElementById('mission-counter');
    this.elMissionScrubBar = document.getElementById('mission-scrub-bar');
    this.elMissionScrubFill = document.getElementById('mission-scrub-fill');
    this.elMissionScrubTicks = document.getElementById('mission-scrub-ticks');
    this.elStageScrubber = document.getElementById('stage-scrubber');
    this.elBentoGrid = document.getElementById('bento-grid');
  }

  async boot() {
    if (IS_LOCAL_HOST) {
      document.querySelectorAll('a[href^="/?project=exoplanet-hunting"]').forEach((link) => {
        link.href = new URL(link.getAttribute('href'), 'https://motive.md');
      });
    }
    this._startUtcClock();
    window.addEventListener('popstate', () => {
      void this._applyRoute(this._parseLocationRoute(), { fromPopstate: true });
    });
    const route = this._parseLocationRoute();
    this.replay.startLoop();
    await this._applyRoute(route, { fromBoot: true });
  }

  _parseLocationRoute() {
    const params = new URLSearchParams(window.location.search || '');
    const view = (params.get('view') || '').trim().toLowerCase();
    const mode = (params.get('mode') || '').trim().toUpperCase();
    const source = (params.get('source') || '').trim().toUpperCase();
    const run = (params.get('run') || '').trim();
    const tic = (params.get('tic') || '').trim();
    const slug = (params.get('slug') || '').trim().toLowerCase();
    const stageRaw = params.get('stage');
    const stage = stageRaw === null || stageRaw.trim() === '' ? null : Number(stageRaw);
    const playRaw = params.get('play');
    const speedRaw = params.get('speed');
    const dossier = params.get('dossier') === '1' || params.get('dossier') === 'true';
    const atmos = params.get('atmos') === '1' || params.get('atmos') === 'true';
    return {
      view: VIEW_IDS.includes(view) ? view : '',
      mode: mode === 'LIVE' || mode === 'REPLAY' ? mode : '',
      source: source === 'LOCAL' || source === 'PUBLIC' ? source : '',
      run,
      tic,
      slug,
      stage: Number.isInteger(stage) ? stage : null,
      play: playRaw === '1' || playRaw === 'true' ? true : (playRaw === '0' || playRaw === 'false' ? false : null),
      speed: speedRaw !== null && speedRaw !== '' ? Number(speedRaw) : null,
      dossier,
      atmos,
    };
  }

  async _resolveBestRunForTic(ticId) {
    const ticStr = String(ticId || '').trim();
    if (!ticStr) return null;
    const slugEntry = this.store.manifest?.discoverySlugs?.[ticStr];
    if (slugEntry?.runId) return slugEntry.runId;
    const cat = await this.store.loadCatalogIndex();
    const matches = (cat?.targets || []).filter((t) => String(t.ticId) === ticStr);
    if (!matches.length) return null;
    const rank = (t) => {
      const rid = String(t.runId || '');
      const st = String(t.status || '').toUpperCase();
      return (
        (rid.includes('holdout') ? 400 : 0) +
        (rid.includes('vet_') ? 300 : 0) +
        (st === 'CANDIDATE' ? 200 : st === 'PROMISING' ? 120 : st === 'MARGINAL' ? 60 : 0) +
        (Number(t.snr) || 0)
      );
    };
    matches.sort((a, b) => rank(b) - rank(a));
    return matches[0].runId;
  }

  async _applyRoute(route, { fromBoot = false, fromPopstate = false } = {}) {
    const routeId = ++this._routeId;
    const current = () => routeId === this._routeId;
    this._suppressUrlSync = true;
    try {
      const hasTarget = Boolean(route.run || route.tic || route.slug);
      const legacyLocalReplay = route.run && route.run !== 'ALL' && !this.store.isPublicRun(route.run);
      const wantsLocal = route.source === 'LOCAL' || (!route.source && (route.mode === 'LIVE' ||
        !route.mode && this.store.isSameOriginLocal() && (!hasTarget || legacyLocalReplay)));
      const source = wantsLocal ? 'LOCAL' : 'PUBLIC';
      const sourceTask = this.setDataSource(source, {
        preferReplay: hasTarget || route.mode === 'REPLAY',
        keepConsoleTarget: hasTarget,
        fromRoute: true,
      });
      if (route.view || fromPopstate) void this.setView(route.view || 'console', { syncUrl: false, load: false });
      await sourceTask;
      if (!current()) return;
      if (wantsLocal) this._pendingLocalRoute = hasTarget && !this.store.manifest ? route : null;

      let runId = route.run;
      let ticId = route.tic;
      if (!runId && route.slug && this.store.manifest?.discoverySlugs) {
        const hit = Object.entries(this.store.manifest.discoverySlugs)
          .find(([, value]) => String(value?.slug || '').toLowerCase() === route.slug);
        if (hit) {
          runId = hit[1].runId;
          ticId ||= hit[0];
        }
      }
      if (this.store.manifest && !runId && ticId) {
        runId = (await this._resolveBestRunForTic(ticId)) || '';
        if (!current()) return;
      }

      const runs = this.store.getRunsMeta();
      const validRun = runId && runId !== 'ALL' && runs.some(run => run.runId === runId);
      const speed = Number.isFinite(route.speed) && route.speed > 0 ? route.speed : 1;
      this.replay.setSpeed(speed);
      this.elSpeedGroup?.querySelectorAll('.speed-btn').forEach(button => {
        button.classList.toggle('active', Number(button.dataset.speed) === speed);
      });

      if (validRun) {
        if (wantsLocal) this._pinnedLocalReplay = true;
        this._setConsoleFeed('REPLAY');
        if (!await this.replay.init(runId) || !current()) return;
        if (this.elRunSelector) this.elRunSelector.value = runId;
        const targets = this.replay.currentRun?.targets || [];
        const targetArg = ticId || (targets[0]?.ticId ?? 0);
        if (route.play === true || ticId || targets.length <= 1 || route.play === false || Number.isFinite(route.stage)) {
          const stage = route.stage ?? (route.play === true ? 0 : PIPELINE_STAGES.length - 1);
          await this.replay.jumpToTarget(runId, targetArg, stage, route.play !== true);
          if (!current()) return;
        }
        this.replay.setPlaying(route.play === true ||
          (route.play !== false && !ticId && targets.length > 1 && !Number.isFinite(route.stage)));
        this._renderScrubTicks();
      } else if (runs.length && this.mode !== 'LIVE' &&
          (runId === 'ALL' || source === 'PUBLIC' && (fromBoot || fromPopstate) || !this.replay.currentRun)) {
        this._setConsoleFeed('REPLAY');
        if (!await this.replay.init('ALL') || !current()) return;
        this.replay.setPlaying(route.play !== false);
        if (this.elRunSelector) this.elRunSelector.value = 'ALL';
        this._renderScrubTicks();
      }
      if (route.mode === 'LIVE' && wantsLocal && !validRun) this._resumeLiveStream();
      await this.setView(route.view || (hasTarget ? 'console' : this.activeView), { syncUrl: false });
      if (!current()) return;

      if (fromPopstate) this._closeTargetOverlays();
      if (validRun && this.getActiveSnapshot()?.target) {
        if (route.dossier) this.hzDossierModal.open();
        else if (route.atmos) this.atmosLabModal.open();
      }
      this._updateDocumentTitle();
    } finally {
      if (current()) this._suppressUrlSync = false;
    }
  }

  _getAppBaseUrl() {
    return IS_LOCAL_HOST ? new URL('https://motive.md/projects/exoplanet-hunting/frontend/')
      : new URL('./', window.location.href);
  }

  buildShareUrl({ runId = null, ticId = null, dossier = false, play = false, usePretty = true } = {}) {
    const snap = this.getActiveSnapshot();
    const rid = runId || snap?.run?.runId || (this.replay.selectedScope !== 'ALL' ? this.replay.selectedScope : '');
    const tid = ticId !== null && ticId !== undefined ? String(ticId) : (snap?.target?.ticId ? String(snap.target.ticId) : '');
    const isLocalOnly = this.dataSource === 'LOCAL';
    const base = isLocalOnly ? this.store.getLocalConsoleUrl() : this._getAppBaseUrl();
    const isHttp = base.protocol === 'http:' || base.protocol === 'https:';

    if (usePretty && isHttp && rid && !isLocalOnly) {
      const discMap = this.store.manifest?.discoverySlugs || {};
      const disc = tid ? discMap[tid] : null;
      const meta = this.store.getRunsMeta().find((r) => r.runId === rid);

      let chosenPath = '';
      let attachTic = false;

      if (disc && disc.runId === rid && disc.path) {
        chosenPath = disc.path;
      } else if (meta?.sharePath) {
        chosenPath = meta.sharePath;
        if (tid && (meta.targetCount || 0) > 1) attachTic = true;
      }

      if (/^r\/[a-z0-9_-]+\/$/.test(chosenPath)) {
        const u = new URL(chosenPath, base);
        if (attachTic) u.searchParams.set('tic', tid);
        if (play) u.searchParams.set('play', '1');
        if (dossier) u.searchParams.set('dossier', '1');
        return u.toString();
      }
    }

    const u = new URL(base.toString());
    if (isLocalOnly) u.searchParams.set('source', 'local');
    if (rid) u.searchParams.set('run', rid);
    if (tid) u.searchParams.set('tic', tid);
    if (play) u.searchParams.set('play', '1');
    if (dossier) u.searchParams.set('dossier', '1');
    return u.toString();
  }

  _updateDocumentTitle() {
    const snap = this.getActiveSnapshot();
    const target = snap?.target;
    const run = snap?.run;
    if (this.activeView === 'console' && target) {
      const label = target.label || `TIC ${target.ticId}`;
      document.title = `${label} · ${target.status || 'REPLAY'} — Exoplanet.md`;
    } else if (this.activeView === 'console' && run) {
      document.title = `${run.title || run.runId} — Exoplanet.md`;
    } else if (this.activeView !== 'console') {
      document.title = `${this.activeView.toUpperCase()} — Exoplanet.md`;
    } else {
      document.title = 'Motive.md / exoplanet-hunting — TESS Mission Console';
    }
  }

  _syncUrl(push = false) {
    if (this._suppressUrlSync || typeof window === 'undefined' || !window.history) return;
    if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return;
    const u = new URL(window.location.href);
    const localOverride = u.searchParams.get('local');
    u.search = '';
    if (localOverride && localOverride === this.store.localOrigin) u.searchParams.set('local', localOverride);
    if (this.dataSource === 'LOCAL') u.searchParams.set('source', 'local');
    else if (this.store.isSameOriginLocal()) u.searchParams.set('source', 'public');

    if (this.activeView !== 'console') {
      u.searchParams.set('view', this.activeView);
    } else if (this.mode === 'LIVE') {
      u.searchParams.set('mode', 'LIVE');
    } else {
      const runId = this.replay.currentRun?.runId || '';
      const ticId = this.replay.currentTarget?.ticId ? String(this.replay.currentTarget.ticId) : '';
      if (this.dataSource === 'PUBLIC' || IS_LOCAL_HOST) {
        if (runId) u.searchParams.set('run', runId);
        if (ticId) u.searchParams.set('tic', ticId);
      }
    }

    const nextStr = u.pathname + u.search;
    if (nextStr === window.location.pathname + window.location.search) return;
    try {
      if (push) window.history.pushState(null, '', nextStr);
      else window.history.replaceState(null, '', nextStr);
    } catch (_) {
      // Ignore History API restrictions in sandboxed iframes
    }
    this._updateDocumentTitle();
  }

  _startUtcClock() {
    if (!this.elUtcClock) return;
    const tick = () => {
      const now = new Date();
      const hh = String(now.getUTCHours()).padStart(2, '0');
      const mm = String(now.getUTCMinutes()).padStart(2, '0');
      const ss = String(now.getUTCSeconds()).padStart(2, '0');
      this.elUtcClock.textContent = `${hh}:${mm}:${ss} UTC`;
    };
    tick();
    setInterval(tick, 1000);
  }

  _bindRail() {
    this.elLeftRail?.querySelectorAll('.rail-btn[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => this.setView(btn.dataset.view));
    });

    this.btnRailToggle?.addEventListener('click', () => {
      if (!this.elLeftRail) return;
      const expanded = this.elLeftRail.classList.toggle('expanded');
      if (this.elRailGlyph) this.elRailGlyph.textContent = expanded ? '«' : '»';
      this.btnRailToggle.dataset.tooltip = expanded ? 'COLLAPSE RAIL' : 'EXPAND RAIL';
    });
  }

  async setView(viewName, { syncUrl = true, load = true } = {}) {
    if (!VIEW_IDS.includes(viewName)) return;
    const sourceId = this._sourceLoadId;
    this.activeView = viewName;

    this.elLeftRail?.querySelectorAll('.rail-btn[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    for (const vid of VIEW_IDS) {
      const el = document.getElementById(`view-${vid}`);
      if (el) {
        el.classList.toggle('hidden', vid !== viewName);
        el.classList.toggle('active', vid === viewName);
      }
    }

    this._updateConsoleAvailability();
    if (syncUrl) this._syncUrl(true);
    if (!load || !this.store.manifest || sourceId !== this._sourceLoadId) return;
    if (viewName === 'fleet') {
      await this.fleetView.ensureLoaded();
    } else if (viewName === 'catalog') {
      await this.catalogView.ensureLoaded();
    } else if (viewName === 'briefing') {
      this.briefingView.updateStats();
    }
  }

  async openInConsole(runId, ticId) {
    const sourceId = this._sourceLoadId;
    const resolvedRun = runId || this.replay.currentRun?.runId;
    if (!resolvedRun || !this.store.getRunsMeta().some(meta => meta.runId === resolvedRun)) return;
    if (this.dataSource === 'LOCAL') {
      this._pinnedLocalReplay = true;
      if (this.mode === 'LIVE') {
        this._setConsoleFeed('REPLAY');
        if (this.liveSse.active) this.liveSse.setPaused(true);
      }
    } else if (this.mode !== 'REPLAY') {
      this._setConsoleFeed('REPLAY');
    }
    await this.setView('console', { syncUrl: false });
    if (sourceId !== this._sourceLoadId) return;
    const targetArg = ticId ? String(ticId) : 0;
    if (this.replay.selectedScope !== resolvedRun && !await this.replay.setScope(resolvedRun)) return;
    if (sourceId !== this._sourceLoadId) return;
    await this.replay.jumpToTarget(resolvedRun, targetArg, PIPELINE_STAGES.length - 1, true);
    if (sourceId !== this._sourceLoadId) return;
    if (this.elRunSelector && resolvedRun) {
      const hasOpt = Array.from(this.elRunSelector.options).some((o) => o.value === resolvedRun);
      if (hasOpt) this.elRunSelector.value = resolvedRun;
    }
    this._renderScrubTicks();
    this._syncLiveBehindPill();
    this._syncUrl(true);
  }

  _populateRunSelector(manifest) {
    if (!this.elRunSelector) return;
    const prevValue = this.elRunSelector.value;
    const runs = manifest?.runs || [];
    const totalTargets = manifest?.totalTargets ?? runs.reduce((a, r) => a + (r.targetCount || 0), 0);
    const scopePrefix = this.dataSource === 'LOCAL' ? 'LOCAL · ' : '';
    let html = `<option value="ALL">${scopePrefix}ALL RUNS · CONTINUOUS MISSION (${runs.length} runs · ${totalTargets} stars)</option>`;
    for (const r of runs) {
      const ord = String(r.order ?? 0).padStart(2, '0');
      const localTag = this.store.isLocalOnlyRun(r.runId) ? ' ★LOCAL' : '';
      html += `<option value="${escapeHtml(r.runId)}">[${ord}] ${escapeHtml(r.title)} (${r.targetCount ?? '?'}★)${localTag}</option>`;
    }
    if (!runs.length) html = '<option value="ALL">NO SAVED REPLAYS</option>';
    this.elRunSelector.disabled = runs.length === 0;
    this.elRunSelector.innerHTML = html;
    if (prevValue && Array.from(this.elRunSelector.options).some((o) => o.value === prevValue)) {
      this.elRunSelector.value = prevValue;
    }
  }

  _buildStageScrubber() {
    if (!this.elStageScrubber) return;
    this.elStageScrubber.innerHTML = PIPELINE_STAGES.map((st, idx) =>
      `<button type="button" class="stage-cell" data-stage-idx="${idx}" title="${escapeHtml(st.label)}: ${escapeHtml(st.desc)}">
         <span class="stage-cell-fill"></span>
         <span class="stage-cell-label">${idx + 1}.${escapeHtml(st.label)}</span>
       </button>`
    ).join('');

    this.elStageScrubber.querySelectorAll('.stage-cell').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.mode !== 'REPLAY') return;
        this.replay.setPlaying(false);
        this.replay.jumpToStage(Number(btn.dataset.stageIdx));
      });
    });
  }

  _bindControls() {
    this.btnModeReplay?.addEventListener('click', () => {
      this.setDataSource('PUBLIC');
    });
    this.btnModeLive?.addEventListener('click', () => {
      this.setDataSource('LOCAL');
    });
    this.btnLiveCatchup?.addEventListener('click', () => this._resumeLiveStream());

    this.elRunSelector?.addEventListener('change', async () => {
      const sourceId = this._sourceLoadId;
      if (this.dataSource === 'LOCAL') {
        this._pinnedLocalReplay = true;
        if (this.mode === 'LIVE') {
          this._setConsoleFeed('REPLAY');
          if (this.liveSse.active) this.liveSse.setPaused(true);
        }
      } else if (this.mode !== 'REPLAY') {
        this._setConsoleFeed('REPLAY');
      }
      if (!await this.replay.setScope(this.elRunSelector.value) || sourceId !== this._sourceLoadId) return;
      this._renderScrubTicks();
      this._syncLiveBehindPill();
      this._syncUrl(true);
    });

    this.btnShareReplay?.addEventListener('click', async () => {
      const snap = this.getActiveSnapshot();
      const rid = snap?.run?.runId || (this.replay.selectedScope !== 'ALL' ? this.replay.selectedScope : '');
      const isLocalOnly = Boolean(rid && this.store.isLocalOnlyRun(rid));
      const url = this.buildShareUrl();
      const ok = await copyToClipboard(url);
      if (ok && this.btnShareReplay) {
        this.btnShareReplay.textContent = isLocalOnly ? 'LOCAL LINK ✓' : 'COPIED ✓';
        this.btnShareReplay.classList.add('is-copied');
        setTimeout(() => {
          this.btnShareReplay.textContent = 'SHARE ↗';
          this.btnShareReplay.classList.remove('is-copied');
        }, 1800);
      }
    });

    this.btnRestart?.addEventListener('click', () => {
      if (this.mode === 'REPLAY') this.replay.restart();
    });
    this.btnStepBack?.addEventListener('click', () => {
      if (this.mode === 'REPLAY') this.replay.stepBackward();
    });
    this.btnStepFwd?.addEventListener('click', () => {
      if (this.mode === 'REPLAY') this.replay.stepForward();
    });
    this.btnPlayPause?.addEventListener('click', () => {
      if (this.mode === 'LIVE') {
        this.liveSse.setPaused(!this.liveSse.paused);
      } else {
        this.replay.togglePlay();
      }
    });

    this.elSpeedGroup?.querySelectorAll('.speed-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const spd = Number(btn.dataset.speed) || 1;
        this.replay.setSpeed(spd);
        this.elSpeedGroup.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    this.elMissionScrubBar?.addEventListener('click', (e) => {
      if (this.mode !== 'REPLAY') return;
      const rect = this.elMissionScrubBar.getBoundingClientRect();
      const frac = (e.clientX - rect.left) / Math.max(1, rect.width);
      this.replay.jumpToFraction(frac);
    });

    // Panel Maximize buttons
    document.querySelectorAll('button[data-maximize]').forEach((btn) => {
      btn.addEventListener('click', () => this.toggleMaximize(btn.dataset.maximize));
    });

    // Raw Evidence / FITS Modal & World/HZ Story Dossier buttons
    document.querySelectorAll('button[data-open-evidence]').forEach((btn) => {
      btn.addEventListener('click', () => this.evidenceModal.open(btn.dataset.openEvidence || 'headers'));
    });
    document.getElementById('btn-open-hz-dossier')?.addEventListener('click', () => {
      this.hzDossierModal.open();
    });
    document.getElementById('btn-open-atmos-lab')?.addEventListener('click', () => {
      this.atmosLabModal.open();
    });
    document.getElementById('btn-atb-dossier')?.addEventListener('click', () => {
      this.hzDossierModal.open();
    });

    // Mobile Tabs
    document.querySelectorAll('#mobile-tabs .mob-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.panel;
        document.querySelectorAll('#mobile-tabs .mob-tab').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('#bento-grid .panel').forEach((p) => {
          p.classList.toggle('mob-active', p.id === targetId);
        });
        requestAnimationFrame(() => {
          window.dispatchEvent(new Event('resize'));
          this._renderSnapshot(this.getActiveSnapshot(), 16);
        });
      });
    });
  }

  _initMobileDefault() {
    document.getElementById('panel-star3d')?.classList.add('mob-active');
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      const tag = (e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      // Two-key navigation chord: G then 1..4
      if (this._awaitingGotoKey) {
        this._awaitingGotoKey = false;
        clearTimeout(this._gotoTimer);
        if (/^[1-4]$/.test(e.key)) {
          e.preventDefault();
          this.setView(VIEW_IDS[Number(e.key) - 1]);
          return;
        }
      }
      if (e.key === 'g' || e.key === 'G') {
        this._awaitingGotoKey = true;
        clearTimeout(this._gotoTimer);
        this._gotoTimer = setTimeout(() => { this._awaitingGotoKey = false; }, 1100);
        return;
      }

      if (e.key === 'Escape') {
        if (this.skyviewCinemaModal.isOpen()) this.skyviewCinemaModal.close();
        else if (this.atmosLabModal.isOpen()) this.atmosLabModal.close();
        else if (this.hzDossierModal.isOpen()) this.hzDossierModal.close();
        else if (this.evidenceModal.isOpen()) this.evidenceModal.close();
        else if (this.maximizedPanelId) this.toggleMaximize(this.maximizedPanelId);
        return;
      }

      if (this.activeView !== 'console') return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (this.mode === 'LIVE') this.liveSse.setPaused(!this.liveSse.paused);
        else this.replay.togglePlay();
      } else if (e.key === '[') {
        if (this.mode === 'REPLAY') this.replay.stepBackward();
      } else if (e.key === ']') {
        if (this.mode === 'REPLAY') this.replay.stepForward();
      } else if (e.key === 'l' || e.key === 'L') {
        if (this.dataSource === 'LOCAL') this._resumeLiveStream();
        else this.setDataSource('LOCAL');
      } else if (e.key === 'p' || e.key === 'P') {
        this.star3dPanel.togglePixelCrt();
      } else if (e.key === 's' || e.key === 'S') {
        this.oscPanel.toggleSapLayer();
      } else if (/^[1-7]$/.test(e.key)) {
        const panel = document.querySelector(`.panel[data-panel-key="${e.key}"]`);
        if (panel) this.toggleMaximize(panel.id);
      }
    });
  }

  toggleMaximize(panelId) {
    if (!this.elBentoGrid) return;
    if (this.maximizedPanelId === panelId) {
      this.maximizedPanelId = null;
      this.elBentoGrid.classList.remove('has-maximized');
      document.querySelectorAll('.panel.is-maximized').forEach((p) => p.classList.remove('is-maximized'));
    } else {
      this.maximizedPanelId = panelId;
      this.elBentoGrid.classList.add('has-maximized');
      document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('is-maximized', p.id === panelId));
    }
  }

  _setConsoleFeed(feed) {
    const next = feed === 'LIVE' ? 'LIVE' : 'REPLAY';
    this.mode = next;
    if (next === 'LIVE') {
      this.replay.setPlaying(false);
    } else if (this.activeView === 'console') {
      this._renderSnapshot(this.replay.getSnapshot(), 16);
    }
    this._updateSourceHud();
    this._syncPlayButton();
    this._syncLiveBehindPill();
  }

  _resumeLiveStream() {
    if (this.dataSource !== 'LOCAL') {
      this.setDataSource('LOCAL');
      return;
    }
    this._pinnedLocalReplay = false;
    this.liveSse.catchUp();
    if (this.liveSse.hasTelemetryEvents()) {
      this._setConsoleFeed('LIVE');
      this._renderSnapshot(this.liveSse.getSnapshot(), 16);
    }
    this._syncLiveBehindPill();
  }

  _updateSourceHud() {
    const isLocal = this.dataSource === 'LOCAL';
    this.btnModeReplay?.classList.toggle('active', !isLocal);
    this.btnModeLive?.classList.toggle('active', isLocal);
    if (this.elTopBar) this.elTopBar.dataset.mode = isLocal ? 'LIVE' : 'REPLAY';

    if (this.elHudModeTag) {
      if (!isLocal) {
        this.elHudModeTag.textContent = 'PUBLIC REPLAY';
        this.elHudModeTag.classList.remove('is-live');
      } else if (this.mode === 'LIVE') {
        this.elHudModeTag.textContent = '● LOCAL LIVE';
        this.elHudModeTag.classList.add('is-live');
      } else {
        this.elHudModeTag.textContent = 'LOCAL REPLAY';
        this.elHudModeTag.classList.add('is-live');
      }
    }

    if (this.elDataPlaneBadge) {
      if (!isLocal) {
        this.elDataPlaneBadge.textContent = 'PUBLIC DATA · MOTIVE.MD';
      } else if (this.liveSse.connectionState === 'CONNECTED' && this.liveSse.hasTelemetryEvents()) {
        this.elDataPlaneBadge.textContent = `LOCAL · LIVE + ${this.store.getRunsMeta().length} RUNS`;
      } else if (!this._localDataConnected) {
        this.elDataPlaneBadge.textContent = this._sourceTask ? 'LOCAL · CONNECTING' : 'LOCAL · OFFLINE';
      } else {
        this.elDataPlaneBadge.textContent = `LOCAL · ${this.store.getRunsMeta().length} RUNS`;
      }
    }
    this.catalogView?.updateSourceBanner?.({
      connected: this._localDataConnected || !isLocal,
      pending: Boolean(this._sourceTask),
    });
    this._updateConsoleAvailability();
  }

  _updateConsoleAvailability(snap = this.getActiveSnapshot()) {
    const local = this.dataSource === 'LOCAL';
    const liveOnly = local && this.mode === 'LIVE' && this.liveSse.hasTelemetryEvents() && !snap?.target;
    const availability = snap?.target ? 'target' : liveOnly ? 'telemetry' : 'empty';
    if (this.elConsoleShell) {
      const source = this.dataSource.toLowerCase();
      if (this.elConsoleShell.dataset.source !== source) this.elConsoleShell.dataset.source = source;
      if (this.elConsoleShell.dataset.availability !== availability) this.elConsoleShell.dataset.availability = availability;
    }
    if (this.elConsoleEmpty && availability === 'empty') {
      const message = this._sourceTask
        ? local ? 'Connecting to the local console…' : 'Loading public replays…'
        : local ? this._localDataConnected ? 'No local replay selected. Waiting for telemetry.' : 'Local archive unavailable. Waiting for telemetry.'
          : 'No public replay selected.';
      if (this.elConsoleEmpty.textContent !== message) this.elConsoleEmpty.textContent = message;
    }
  }

  _showLocalOfflineNotice(errMsg = '') {
    if (!this.elNotice) return;
    const origin = this.store.getLocalDisplayOrigin();
    const detail = errMsg ? ` (${escapeHtml(errMsg)})` : '';
    this.elNotice.classList.remove('hidden');
    this.elNotice.innerHTML =
      `<span>LOCAL CONSOLE NOT DETECTED AT <code>${escapeHtml(origin)}</code>${detail} — RUN <code>exo_console.py</code> LOCALLY FOR LATEST CATALOG, REPLAYS &amp; LIVE STREAM</span>` +
      `<span class="notice-actions">` +
      `<button type="button" class="mini-btn accent-cyan" id="btn-notice-retry-local">RETRY LOCAL</button>` +
      `<button type="button" class="mini-btn" id="btn-notice-switch-public">SWITCH TO PUBLIC</button>` +
      `</span>`;
    document.getElementById('btn-notice-retry-local')?.addEventListener('click', () => {
      void this._refreshLocalData();
    });
    document.getElementById('btn-notice-switch-public')?.addEventListener('click', () => {
      this.setDataSource('PUBLIC');
    });
  }

  _hideNotice() {
    if (this.elNotice) {
      this.elNotice.classList.add('hidden');
    }
  }

  _startLocalAutoRefresh() {
    this._stopLocalAutoRefresh();
    this._localPollTimer = setInterval(() => {
      if (this.dataSource !== 'LOCAL') return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void this._refreshLocalData();
    }, 15000);
  }

  _stopLocalAutoRefresh() {
    if (this._localPollTimer) {
      clearInterval(this._localPollTimer);
      this._localPollTimer = null;
    }
  }

  async _refreshLocalData() {
    const sourceId = this._sourceLoadId;
    if (this.dataSource !== 'LOCAL' || this._sourceTask || this._localRefreshId === sourceId) return;
    this._localRefreshId = sourceId;
    try {
      const result = await this.store.checkForUpdates();
      if (sourceId !== this._sourceLoadId || result.stale) return;
      this._localDataConnected = result.ok;
      if (!result.ok) {
        this._showLocalOfflineNotice(result.error);
        this._updateSourceHud();
        return;
      }
      this._hideNotice();
      if (this._pendingLocalRoute) {
        const route = this._pendingLocalRoute;
        this._pendingLocalRoute = null;
        await this._applyRoute(route);
        return;
      }
      if (result.updated) {
        await this._displayArchive(sourceId, { refresh: true });
      }
      if (sourceId === this._sourceLoadId) this._updateSourceHud();
    } finally {
      if (this._localRefreshId === sourceId) this._localRefreshId = null;
    }
  }

  _closeTargetOverlays() {
    this.skyviewCinemaModal.close();
    this.hzDossierModal.close();
    this.atmosLabModal.close();
    this.evidenceModal.close();
    this.hudFlash.hide();
    this.contextPopovers.hide();
  }

  setDataSource(nextSource, { force = false, preferReplay = false, keepConsoleTarget = false, fromRoute = false } = {}) {
    const target = nextSource === 'LOCAL' ? 'LOCAL' : 'PUBLIC';
    if (target === this.dataSource && this._sourceTask) return this._sourceTask;
    if (target === this.dataSource && !force && this.store.manifest) {
      if (target === 'LOCAL' && !fromRoute && !preferReplay) this._resumeLiveStream();
      return;
    }

    if (!fromRoute) {
      ++this._routeId;
      this._suppressUrlSync = false;
    }
    const sourceId = ++this._sourceLoadId;
    this.dataSource = target;
    this.mode = 'REPLAY';
    this._localDataConnected = false;
    this._pinnedLocalReplay = target === 'LOCAL' && preferReplay;
    if (target === 'PUBLIC') this._pendingLocalRoute = null;

    const request = this.store.setDataSource(target, { force: true });
    this._sourceTask = this._finishSourceChange(sourceId, request, { keepConsoleTarget, fromRoute });
    this.replay.reset();
    this.liveSse.reset();
    this._stopLocalAutoRefresh();
    this._closeTargetOverlays();
    this.eventRail.clearAll();
    this.skyPanel.resetTarget();
    this.oscPanel.setHighlightEpoch(null);
    this._renderSnapshot(null, 0);
    this._populateRunSelector(null);
    this._renderScrubTicks();
    this._hideNotice();
    this.catalogView.invalidate();
    this.fleetView.invalidate();
    this.briefingView.updateStats({ refreshLive: false });
    this._updateSourceHud();

    if (target === 'LOCAL') {
      this.liveSse.connect(this.store.getLocalSseUrl());
      this._startLocalAutoRefresh();
    }
    if (!fromRoute) this._syncUrl(true);
    return this._sourceTask;
  }

  async _finishSourceChange(sourceId, request, { keepConsoleTarget, fromRoute }) {
    try {
      const result = await request;
      if (sourceId !== this._sourceLoadId || result.stale) return;
      if (this.dataSource === 'LOCAL') {
        this._localDataConnected = result.ok;
        if (!result.ok) this._showLocalOfflineNotice(result.error);
      } else if (this.store.usingFallback && this.elNotice) {
        this.elNotice.textContent = 'Public archive unavailable. Showing the built-in TOI-270 control.';
        this.elNotice.classList.remove('hidden');
      }
      if (result.ok) await this._displayArchive(sourceId, { keepConsoleTarget, refresh: false });
    } finally {
      if (sourceId === this._sourceLoadId) {
        this._sourceTask = null;
        this._updateSourceHud();
        if (!fromRoute) this._syncUrl(false);
      }
    }
  }

  async _displayArchive(sourceId, { keepConsoleTarget = false, refresh = false } = {}) {
    const manifest = this.store.manifest;
    this._populateRunSelector(manifest);
    this.briefingView.updateStats();
    if (refresh) {
      this.catalogView.invalidate();
      this.fleetView.invalidate();
    }
    const runs = this.store.getRunsMeta();
    if (!keepConsoleTarget) {
      const selected = this.replay.currentRun?.runId;
      const selectedExists = runs.some(run => run.runId === selected);
      if (refresh && selectedExists) {
        if (this.replay.selectedScope === 'ALL') {
          this.replay.runOrder = runs.map(run => run.runId);
          this.replay.runIdx = this.replay.runOrder.indexOf(selected);
        }
      } else {
        const scope = this.dataSource === 'LOCAL' ? runs.at(-1)?.runId || 'ALL' : 'ALL';
        if (!await this.replay.init(scope) || sourceId !== this._sourceLoadId) return;
        if (this.mode !== 'LIVE') this.replay.setPlaying(this.dataSource === 'PUBLIC');
        if (this.elRunSelector) this.elRunSelector.value = scope;
      }
      this._renderScrubTicks();
    }
    await this.setView(this.activeView, { syncUrl: false });
  }

  setMode(newMode) {
    if (newMode === 'LIVE') {
      this.setDataSource('LOCAL');
    } else {
      this.setDataSource('PUBLIC');
    }
  }

  getActiveSnapshot() {
    return this.mode === 'LIVE' ? this.liveSse.getSnapshot() : this.replay.getSnapshot();
  }

  _syncLiveBehindPill() {
    if (!this.elLiveBehindPill || !this.elLiveBehindText) return;
    const st = this.liveSse.getStatus();
    if (this.dataSource === 'LOCAL' && this.mode === 'REPLAY' && st.hasTelemetry) {
      this.elLiveBehindPill.classList.remove('hidden');
      this.elLiveBehindText.textContent = `LOCAL REPLAY · LIVE STREAM ACTIVE`;
      if (this.btnLiveCatchup) this.btnLiveCatchup.textContent = 'LIVE STREAM';
      return;
    }
    const show = this.mode === 'LIVE' && st.active && st.paused;
    this.elLiveBehindPill.classList.toggle('hidden', !show);
    if (show) {
      this.elLiveBehindText.textContent = `PAUSED · +${st.behindCount} BEHIND`;
      if (this.btnLiveCatchup) this.btnLiveCatchup.textContent = 'CATCH UP';
    }
  }

  _updateLiveIndicators(st) {
    if (this.elLiveDot) {
      this.elLiveDot.className = 'live-dot';
      if (st.active) {
        if (st.connectionState === 'CONNECTED') this.elLiveDot.classList.add('connected');
        else if (st.connectionState === 'RECONNECTING') this.elLiveDot.classList.add('reconnecting');
        else if (st.connectionState === 'ERROR') this.elLiveDot.classList.add('error');
      }
    }
    if (this.dataSource === 'LOCAL' && st.connectionState === 'CONNECTED' && !this._localDataConnected) {
      void this._refreshLocalData();
    }
    this._updateSourceHud();
    this._syncLiveBehindPill();
    this._syncPlayButton();
  }

  _syncPlayButton() {
    if (!this.btnPlayPause) return;
    const isPlaying = this.mode === 'LIVE' ? !this.liveSse.paused : this.replay.playing;
    this.btnPlayPause.textContent = isPlaying ? '⏸ PAUSE' : '▶ PLAY';
    this.btnPlayPause.classList.toggle('is-paused', !isPlaying);
    if (this.elGlobalLed) {
      this.elGlobalLed.classList.toggle('paused', !isPlaying);
    }
  }

  _onReplayStateChange(snap, reason) {
    if (reason === 'init' || reason === 'run' || reason === 'restart') {
      this._renderScrubTicks();
    }
    if (reason === 'run' || reason === 'target' || reason === 'jump' || reason === 'scrub' || reason === 'restart') {
      if (!this.replay.playing) this._syncUrl(false);
      this._updateDocumentTitle();
    }
    this._syncPlayButton();
  }

  _renderScrubTicks() {
    if (!this.elMissionScrubTicks) return;
    const run = this.replay.currentRun;
    const targets = run?.targets || [];
    if (this.replay.selectedScope === 'ALL' || targets.length === 0) {
      this.elMissionScrubTicks.innerHTML = '';
      return;
    }
    this.elMissionScrubTicks.innerHTML = targets.map((t, i) => {
      const pct = ((i + 0.5) / targets.length) * 100;
      return `<span class="scrub-tick" style="left:${pct}%;background:${statusColor(t.status)}" title="${escapeHtml(t.label)} (${escapeHtml(t.status)})"></span>`;
    }).join('');
  }

  _onFrame(replaySnap, dtMs) {
    if (this.activeView === 'briefing') {
      if (this.dataSource === 'PUBLIC') this.briefingView.renderFrame(dtMs);
      return;
    }
    if (this.activeView !== 'console') {
      return;
    }
    const snap = this.mode === 'LIVE' ? this.liveSse.getSnapshot() : replaySnap;
    this._renderSnapshot(snap, dtMs);
  }

  _renderSnapshot(snap, dtMs) {
    const target = snap?.target;
    const run = snap?.run;
    this._updateConsoleAvailability(snap);
    const stageIdx = snap?.stageIdx ?? 0;
    const targetKey = `${run?.runId || ''}|${target?.ticId || ''}`;
    if (targetKey !== this.lastTargetKey) {
      this.lastTargetKey = targetKey;
      this.lastVerdictKey = '';
      this.activeSectorIdx = 0;
      this.selectedPassIdx = null;
      this._updateTopHud(target);
      if (target && this.activeView === 'console') {
        // Quiet & unobstructed during REPLAY: docked Panel G Target Brief updates smoothly without floating popups!
        this.eventRail.recordAcquire(run, target);
      }
    }

    if (stageIdx !== this.lastStageIdx) {
      this.lastStageIdx = stageIdx;
      this._updateActiveStagePanels(stageIdx);
      if (snap?.playing && stageIdx > 0 && stageIdx < PIPELINE_STAGES.length - 1) {
        this.sfx.playTick();
      }
    }

    if (target && stageIdx >= PIPELINE_STAGES.length - 1 && this.lastVerdictKey !== targetKey) {
      this.lastVerdictKey = targetKey;
      if (this.activeView === 'console') {
        this.eventRail.recordVerdict(run, target);
        // Only pop floating NASA alert card in LIVE mode for genuine high-priority hits (never spam during REPLAY!)
        const stUp = String(target.status || '').toUpperCase();
        if (this.mode === 'LIVE' && (stUp === 'CANDIDATE' || stUp === 'PROMISING')) {
          this.hudFlash.triggerVerdict(target);
        }
      }
    }

    this._updateTransportHud(snap);

    this.skyPanel.render(snap, this.activeSectorIdx, dtMs);
    this.star3dPanel.render(snap, this.selectedPassIdx, dtMs);
    this.oscPanel.render(snap, this.activeSectorIdx, this.selectedPassIdx);
    this.blsPanel.render(snap, this.selectedPassIdx);
    this.vetPanel.render(snap, this.selectedPassIdx);
    this.pixelPanel.render(snap, this.activeSectorIdx, this.selectedPassIdx);
    this.agentPanel.render(snap, dtMs);
  }

  _updateActiveStagePanels(stageIdx) {
    const stagePanelsMap = [
      ['panel-agent'],                         // 0 QUEUE
      ['panel-agent'],                         // 1 CLAIM
      ['panel-agent'],                         // 2 INTENT
      ['panel-sky', 'panel-oscilloscope'],     // 3 MAST_DL
      ['panel-sky', 'panel-oscilloscope'],     // 4 FITS_HASH
      ['panel-oscilloscope'],                  // 5 QUALITY
      ['panel-oscilloscope'],                  // 6 EDGE_TRIM
      ['panel-oscilloscope'],                  // 7 DETREND
      ['panel-oscilloscope', 'panel-star3d'],  // 8 ROT_PW
      ['panel-bls'],                           // 9 BLS_SCAN
      ['panel-vetting', 'panel-pixel'],        // 10 VET_8GATE
      ['panel-star3d', 'panel-agent'],         // 11 REPORT
    ];
    const activeSet = new Set(stagePanelsMap[stageIdx] || []);
    document.querySelectorAll('#bento-grid .panel').forEach((p) => {
      p.classList.toggle('stage-active-panel', activeSet.has(p.id));
    });
  }

  _updateTopHud(target) {
    const star = target?.star || {};
    if (this.elHudTic) this.elHudTic.textContent = target ? target.label || `TIC ${target.ticId}` : 'TIC —';
    if (this.elHudSpectral) this.elHudSpectral.textContent = target ? inferSpectralClass(star.teff, star.spectralClass) : '—';
    if (this.elHudTeff) this.elHudTeff.textContent = star.teff ? `${Math.round(star.teff)} K` : '— K';
    if (this.elHudRad) this.elHudRad.textContent = `${fmtNum(star.radiusRsun, 3)} R☉`;
    if (this.elHudDist) this.elHudDist.textContent = `${fmtNum(star.distPc, 2)} pc`;
    if (this.elHudStatus) {
      this.elHudStatus.textContent = target ? target.status || 'NULL' : 'IDLE';
      this.elHudStatus.className = target ? `hud-status-pill ${statusCssClass(target.status)}` : 'hud-status-pill';
    }
  }

  _updateTransportHud(snap) {
    const stageIdx = snap?.stageIdx ?? 0;
    const stageProg = snap?.stageProgress ?? 0;
    const counts = snap?.counts || { currentTargetNumber: 0, totalTargets: 0, fraction: 0 };

    if (this.elMissionCounter) {
      const stageName = PIPELINE_STAGES[stageIdx]?.label || 'IDLE';
      this.elMissionCounter.textContent = `TARGET ${counts.currentTargetNumber}/${counts.totalTargets} · STAGE ${stageIdx + 1}/12 [${stageName}]`;
    }
    if (this.elMissionScrubFill) {
      this.elMissionScrubFill.style.width = `${Math.max(0, Math.min(100, counts.fraction * 100)).toFixed(2)}%`;
    }

    if (this.elStageScrubber) {
      const cells = this.elStageScrubber.children;
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        const fill = cell.firstElementChild;
        cell.classList.toggle('done', i < stageIdx);
        cell.classList.toggle('active', i === stageIdx);
        if (fill) {
          fill.style.width = i < stageIdx ? '100%' : i === stageIdx ? `${Math.round(stageProg * 100)}%` : '0%';
        }
      }
    }
  }
}

const app = new ExoplanetConsoleApp();
app.boot();
