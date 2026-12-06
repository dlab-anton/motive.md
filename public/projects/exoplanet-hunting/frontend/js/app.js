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
import { DataStore } from './data-store.js';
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
    this.mode = 'REPLAY'; // 'REPLAY' | 'LIVE'
    this.activeSectorIdx = 0;
    this.selectedPassIdx = null;
    this.lastTargetKey = '';
    this.lastStageIdx = -1;
    this.lastVerdictKey = '';
    this.maximizedPanelId = null;
    this._awaitingGotoKey = false;
    this._gotoTimer = null;

    this.store = new DataStore();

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
    });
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
        if (this.mode === 'LIVE' && this.activeView === 'console') {
          this._renderSnapshot(snap, 16);
        }
      },
      onStatus: (st) => this._updateLiveIndicators(st),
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
      getCtx,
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
      (opts) => this.buildShareUrl(opts)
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
    this.btnRailToggle = document.getElementById('btn-rail-toggle');
    this.elRailGlyph = document.getElementById('rail-toggle-glyph');

    this.elTopBar = document.getElementById('top-bar');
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
    const manifest = await this.store.loadManifest();
    if (this.store.usingFallback && this.elNotice) {
      this.elNotice.classList.remove('hidden');
      this.elNotice.innerHTML =
        `<span>DATA BUNDLE <code>./data/manifest.json</code> NOT FOUND — DISPLAYING BUILT-IN TOI-270 CONTROL FALLBACK</span>` +
        `<button type="button" class="mini-btn" id="btn-dismiss-notice">DISMISS</button>`;
      document.getElementById('btn-dismiss-notice')?.addEventListener('click', () => {
        this.elNotice.classList.add('hidden');
      });
    }

    this._populateRunSelector(manifest);
    if (IS_LOCAL_HOST) {
      document.querySelectorAll('a[href^="/?project=exoplanet-hunting"]').forEach((link) => {
        link.href = new URL(link.getAttribute('href'), 'https://motive.md');
      });
    }
    this._startUtcClock();
    this.briefingView.updateStats();

    const route = this._parseLocationRoute();
    await this._applyRoute(route, { fromBoot: true });
    this.replay.startLoop();

    window.addEventListener('popstate', () => {
      const r = this._parseLocationRoute();
      this._applyRoute(r, { fromPopstate: true });
    });
  }

  _parseLocationRoute() {
    const params = new URLSearchParams(window.location.search || '');
    const view = (params.get('view') || '').trim().toLowerCase();
    const mode = (params.get('mode') || '').trim().toUpperCase();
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
    this._suppressUrlSync = true;
    try {
      let runId = route.run;
      let ticId = route.tic;

      // Optional slug resolution (?slug=toi-6621)
      if (!runId && route.slug && this.store.manifest?.discoverySlugs) {
        const entries = Object.entries(this.store.manifest.discoverySlugs);
        const hit = entries.find(([, v]) => String(v?.slug || '').toLowerCase() === route.slug);
        if (hit) {
          ticId = ticId || hit[0];
          runId = hit[1].runId;
        }
      }

      if (!runId && ticId) {
        runId = (await this._resolveBestRunForTic(ticId)) || '';
      }

      const runsMeta = this.store.getRunsMeta();
      const validRun = runId && runId !== 'ALL' && runsMeta.some((r) => r.runId === runId);

      const speed = Number.isFinite(route.speed) && route.speed > 0 ? route.speed : 1;
      this.replay.setSpeed(speed);
      this.elSpeedGroup?.querySelectorAll('.speed-btn').forEach((button) => {
        button.classList.toggle('active', Number(button.dataset.speed) === speed);
      });

      if (validRun) {
        await this.replay.init(runId);
        if (this.elRunSelector) this.elRunSelector.value = runId;
        const targets = this.replay.currentRun?.targets || [];
        const isSingle = targets.length <= 1;
        const hasSpecificTarget = Boolean(ticId) || isSingle;
        const targetArg = ticId || (targets[0]?.ticId ?? 0);

        if (route.play === true) {
          const stIdx = Number.isFinite(route.stage) ? route.stage : 0;
          await this.replay.jumpToTarget(runId, targetArg, stIdx, false);
          this.replay.setPlaying(true);
        } else if (hasSpecificTarget || route.play === false || Number.isFinite(route.stage)) {
          const stIdx = Number.isFinite(route.stage) ? route.stage : PIPELINE_STAGES.length - 1;
          await this.replay.jumpToTarget(runId, targetArg, stIdx, true);
        } else {
          this.replay.setPlaying(true);
        }
        this._renderScrubTicks();
      } else if (fromBoot || runId === 'ALL' || (fromPopstate && !route.view && !route.mode)) {
        await this.replay.init('ALL');
        this.replay.setPlaying(route.play !== false);
        if (this.elRunSelector) this.elRunSelector.value = 'ALL';
        this._renderScrubTicks();
      }

      this.setMode(route.mode || 'REPLAY');

      if (route.view) {
        await this.setView(route.view);
      } else if (validRun || fromPopstate) {
        await this.setView('console');
      }

      if (fromPopstate) {
        this.skyviewCinemaModal.close();
        this.hzDossierModal.close();
        this.atmosLabModal.close();
      }
      if (route.dossier && this.replay.currentTarget) {
        this.hzDossierModal.open();
      } else if (route.atmos && this.replay.currentTarget) {
        this.atmosLabModal.open();
      }

      this._updateDocumentTitle();
    } finally {
      this._suppressUrlSync = false;
    }
  }

  _getAppBaseUrl() {
    // Resolves cleanly whether hosted at "/", "/projects/exoplanet-hunting/frontend/", or localhost
    return new URL('./', window.location.href);
  }

  buildShareUrl({ runId = null, ticId = null, dossier = false, play = false, usePretty = true } = {}) {
    const snap = this.getActiveSnapshot();
    const rid = runId || snap?.run?.runId || (this.replay.selectedScope !== 'ALL' ? this.replay.selectedScope : '');
    const tid = ticId !== null && ticId !== undefined ? String(ticId) : (snap?.target?.ticId ? String(snap.target.ticId) : '');
    const base = this._getAppBaseUrl();
    const isHttp = base.protocol === 'http:' || base.protocol === 'https:';

    if (usePretty && isHttp && rid) {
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

      if (chosenPath) {
        const u = new URL(chosenPath, base);
        if (attachTic) u.searchParams.set('tic', tid);
        if (play) u.searchParams.set('play', '1');
        if (dossier) u.searchParams.set('dossier', '1');
        return u.toString();
      }
    }

    const u = new URL(base.toString());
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
    u.search = '';

    if (this.activeView !== 'console') {
      u.searchParams.set('view', this.activeView);
    } else if (this.mode === 'LIVE') {
      u.searchParams.set('mode', 'LIVE');
    } else {
      const runId = this.replay.currentRun?.runId || '';
      const ticId = this.replay.currentTarget?.ticId ? String(this.replay.currentTarget.ticId) : '';
      if (runId) u.searchParams.set('run', runId);
      if (ticId) u.searchParams.set('tic', ticId);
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

  async setView(viewName, { syncUrl = true } = {}) {
    if (!VIEW_IDS.includes(viewName)) return;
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

    if (viewName === 'fleet') {
      await this.fleetView.ensureLoaded();
    } else if (viewName === 'catalog') {
      await this.catalogView.ensureLoaded();
    } else if (viewName === 'briefing') {
      this.briefingView.updateStats();
    }
    if (syncUrl) this._syncUrl(true);
  }

  async openInConsole(runId, ticId) {
    if (this.mode !== 'REPLAY') this.setMode('REPLAY');
    await this.setView('console', { syncUrl: false });
    const targetArg = ticId ? String(ticId) : 0;
    const resolvedRun = runId || this.replay.currentRun?.runId;
    if (resolvedRun && this.replay.selectedScope !== resolvedRun) {
      await this.replay.setScope(resolvedRun);
    }
    await this.replay.jumpToTarget(resolvedRun, targetArg, PIPELINE_STAGES.length - 1, true);
    if (this.elRunSelector && resolvedRun) {
      const hasOpt = Array.from(this.elRunSelector.options).some((o) => o.value === resolvedRun);
      if (hasOpt) this.elRunSelector.value = resolvedRun;
    }
    this._renderScrubTicks();
    this._syncUrl(true);
  }

  _populateRunSelector(manifest) {
    if (!this.elRunSelector) return;
    const runs = manifest?.runs || [];
    const totalTargets = manifest?.totalTargets ?? runs.reduce((a, r) => a + (r.targetCount || 0), 0);
    let html = `<option value="ALL">ALL RUNS · CONTINUOUS MISSION (${runs.length} runs · ${totalTargets} stars)</option>`;
    for (const r of runs) {
      const ord = String(r.order ?? 0).padStart(2, '0');
      html += `<option value="${escapeHtml(r.runId)}">[${ord}] ${escapeHtml(r.title)} (${r.targetCount ?? '?'}★)</option>`;
    }
    this.elRunSelector.innerHTML = html;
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
      this.setMode('REPLAY');
      this.setView('console');
    });
    this.btnModeLive?.addEventListener('click', () => {
      this.setMode('LIVE');
      this.setView('console');
    });
    this.btnLiveCatchup?.addEventListener('click', () => this.liveSse.catchUp());

    this.elRunSelector?.addEventListener('change', async () => {
      if (this.mode !== 'REPLAY') this.setMode('REPLAY');
      await this.replay.setScope(this.elRunSelector.value);
      this._renderScrubTicks();
      this._syncUrl(true);
    });

    this.btnShareReplay?.addEventListener('click', async () => {
      const url = this.buildShareUrl();
      const ok = await copyToClipboard(url);
      if (ok && this.btnShareReplay) {
        this.btnShareReplay.textContent = 'COPIED ✓';
        this.btnShareReplay.classList.add('is-copied');
        setTimeout(() => {
          this.btnShareReplay.textContent = 'SHARE ↗';
          this.btnShareReplay.classList.remove('is-copied');
        }, 1600);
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
        if (this.mode === 'LIVE') this.liveSse.catchUp();
        else this.setMode('LIVE');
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

  setMode(newMode) {
    if (this.mode === newMode) return;
    this.mode = newMode;
    const dataBadge = document.getElementById('data-plane-badge');
    const noticeEl = document.getElementById('global-notice');
    this.btnModeReplay?.classList.toggle('active', newMode === 'REPLAY');
    this.btnModeLive?.classList.toggle('active', newMode === 'LIVE');
    if (this.elTopBar) this.elTopBar.dataset.mode = newMode;
    if (this.elHudModeTag) {
      this.elHudModeTag.textContent = newMode === 'LIVE' ? '● LOCAL STREAM' : 'PUBLIC REPLAY';
      this.elHudModeTag.classList.toggle('is-live', newMode === 'LIVE');
    }

    if (newMode === 'LIVE') {
      this.replay.setPlaying(false);
      const sseUrl = IS_LOCAL_HOST ? '/api/events' : 'http://127.0.0.1:8765/api/events';
      if (dataBadge) dataBadge.textContent = IS_LOCAL_HOST ? 'LOCAL STREAM · 127.0.0.1' : 'LOCAL STREAM · CONNECTING';
      if (noticeEl) noticeEl.classList.add('hidden');
      this.liveSse.connect(sseUrl);
    } else {
      this.liveSse.disconnect();
      if (dataBadge) dataBadge.textContent = 'PUBLIC DATA · MOTIVE.MD';
      if (noticeEl) noticeEl.classList.add('hidden');
      this.elLiveBehindPill?.classList.add('hidden');
      this._renderSnapshot(this.replay.getSnapshot(), 16);
    }
    this._syncUrl(false);
  }

  getActiveSnapshot() {
    return this.mode === 'LIVE' ? this.liveSse.getSnapshot() : this.replay.getSnapshot();
  }

  _updateLiveIndicators(st) {
    const noticeEl = document.getElementById('global-notice');
    const dataBadge = document.getElementById('data-plane-badge');
    if (this.elLiveDot) {
      this.elLiveDot.className = 'live-dot';
      if (st.active) {
        if (st.connectionState === 'CONNECTED') this.elLiveDot.classList.add('connected');
        else if (st.connectionState === 'RECONNECTING') this.elLiveDot.classList.add('reconnecting');
        else if (st.connectionState === 'ERROR') this.elLiveDot.classList.add('error');
      }
    }
    if (st.active && this.mode === 'LIVE') {
      if (st.connectionState === 'CONNECTED') {
        if (noticeEl) noticeEl.classList.add('hidden');
        if (dataBadge) dataBadge.textContent = 'LOCAL STREAM · CONNECTED';
      } else if (st.connectionState === 'ERROR' || st.connectionState === 'RECONNECTING') {
        if (dataBadge) dataBadge.textContent = 'LOCAL STREAM · OFFLINE';
        if (noticeEl) {
          noticeEl.textContent = 'Local stream not detected on 127.0.0.1:8765 — start your local stream server or switch back to PUBLIC REPLAY.';
          noticeEl.classList.remove('hidden');
        }
      }
    }
    if (this.elLiveBehindPill && this.elLiveBehindText) {
      const show = st.active && st.paused;
      this.elLiveBehindPill.classList.toggle('hidden', !show);
      if (show) {
        this.elLiveBehindText.textContent = `PAUSED · +${st.behindCount} BEHIND`;
      }
    }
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
      this.briefingView.renderFrame(dtMs);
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
    this.skyviewCinemaModal.updateThumbnail(snap?.target, this.selectedPassIdx);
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
    if (!target) {
      if (this.elHudTic) this.elHudTic.textContent = 'TIC —';
      return;
    }
    const star = target.star || {};
    if (this.elHudTic) this.elHudTic.textContent = target.label || `TIC ${target.ticId}`;
    if (this.elHudSpectral) this.elHudSpectral.textContent = inferSpectralClass(star.teff, star.spectralClass);
    if (this.elHudTeff) this.elHudTeff.textContent = star.teff ? `${Math.round(star.teff)} K` : '— K';
    if (this.elHudRad) this.elHudRad.textContent = `${fmtNum(star.radiusRsun, 3)} R☉`;
    if (this.elHudDist) this.elHudDist.textContent = `${fmtNum(star.distPc, 2)} pc`;
    if (this.elHudStatus) {
      this.elHudStatus.textContent = target.status || 'NULL';
      this.elHudStatus.className = `hud-status-pill ${statusCssClass(target.status)}`;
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
