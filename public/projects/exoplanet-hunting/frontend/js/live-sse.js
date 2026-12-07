// ============================================================================
// Exoplanet.md — Live SSE Telemetry Stream Client + Pause & Catch-Up Buffer
// ============================================================================

import { PIPELINE_STAGES, STAGE_INDEX } from './constants.js';
import { normalizeTarget } from './data-store.js';

const MAX_EVENT_BUFFER = 5000;

export class LiveSSEClient {
  constructor(callbacks = {}) {
    this.onUpdate = callbacks.onUpdate || (() => {});
    this.onStatus = callbacks.onStatus || (() => {});
    this.onCatalogChange = callbacks.onCatalogChange || (() => {});

    this.active = false;
    this.paused = false;
    this.connectionState = 'DISCONNECTED'; // CONNECTED | RECONNECTING | DISCONNECTED | ERROR
    this.eventSource = null;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.lastSeq = 0;

    this.eventLog = []; // full received ring buffer
    this.playheadIdx = -1; // index into eventLog currently rendered
    this.liveRun = createEmptyLiveRun();
    this.liveTargetsMap = new Map();
    this.activeTargetTic = null;
    this.stageIdx = 0;
    this.leaseExpiresAt = null;
    this.logs = [];
  }

  reset() {
    this.disconnect();
    this.paused = false;
    this.reconnectAttempt = 0;
    this.lastSeq = 0;
    this.eventLog = [];
    this.playheadIdx = -1;
    this.liveRun = createEmptyLiveRun();
    this.liveTargetsMap.clear();
    this.activeTargetTic = null;
    this.stageIdx = 0;
    this.leaseExpiresAt = null;
    this.logs = [];
  }

  connect(url = '/api/events') {
    this.disconnect();
    this.active = true;
    this.connectionState = 'RECONNECTING';
    this.onStatus(this.getStatus());

    const fullUrl = this.lastSeq > 0 ? `${url}?after=${this.lastSeq}` : url;
    try {
      const es = new EventSource(fullUrl);
      this.eventSource = es;

      es.onopen = () => {
        if (this.eventSource !== es) return;
        this.reconnectAttempt = 0;
        this.connectionState = 'CONNECTED';
        this._pushLog('SYSTEM', 'SSE stream connected to /api/events', 'pass');
        this.onStatus(this.getStatus());
      };

      es.onmessage = (evt) => {
        if (this.eventSource === es) this._handleRawMessage(evt.data, evt.lastEventId);
      };

      es.onerror = () => {
        if (this.eventSource !== es || !this.active) return;
        this.connectionState = 'RECONNECTING';
        this.onStatus(this.getStatus());
        try { es.close(); } catch (_) {}
        this.eventSource = null;

        const delays = [1000, 2000, 5000];
        const delay = delays[Math.min(this.reconnectAttempt, delays.length - 1)];
        this.reconnectAttempt += 1;
        this._pushLog('SSE', `Stream disconnected — retrying in ${delay / 1000}s (attempt ${this.reconnectAttempt})`, 'warn');
        this.onUpdate(this.getSnapshot());

        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
          if (this.active) this.connect(url);
        }, delay);
      };
    } catch (err) {
      this.connectionState = 'ERROR';
      this._pushLog('SSE', `EventSource error: ${err.message}`, 'fail');
      this.onStatus(this.getStatus());
    }
  }

  disconnect() {
    this.active = false;
    clearTimeout(this.reconnectTimer);
    if (this.eventSource) {
      try { this.eventSource.close(); } catch (_) {}
      this.eventSource = null;
    }
    this.connectionState = 'DISCONNECTED';
    this.onStatus(this.getStatus());
  }

  setPaused(val) {
    this.paused = Boolean(val);
    if (!this.paused) {
      this.catchUp();
    } else {
      this.onStatus(this.getStatus());
    }
  }

  catchUp() {
    this.paused = false;
    if (this.eventLog.length > 0 && this.playheadIdx < this.eventLog.length - 1) {
      for (let i = this.playheadIdx + 1; i < this.eventLog.length; i++) {
        this._applyEvent(this.eventLog[i]);
      }
      this.playheadIdx = this.eventLog.length - 1;
    }
    this.onStatus(this.getStatus());
    this.onUpdate(this.getSnapshot());
  }

  getBehindCount() {
    if (this.eventLog.length === 0) return 0;
    return Math.max(0, (this.eventLog.length - 1) - this.playheadIdx);
  }

  hasTelemetryEvents() {
    return this.liveTargetsMap.size > 0 || this.eventLog.some((e) => {
      const t = String(e?.type || '');
      return t && t !== 'heartbeat' && t !== 'replay.packed' && t !== 'catalog.updated' &&
        !(t === 'session.started' && e.runId === 'console-boot' && e.source === 'system');
    });
  }

  getStatus() {
    return {
      active: this.active,
      paused: this.paused,
      connectionState: this.connectionState,
      behindCount: this.getBehindCount(),
      totalEvents: this.eventLog.length,
      hasTelemetry: this.hasTelemetryEvents(),
      lastSeq: this.lastSeq,
    };
  }

  _handleRawMessage(rawData, lastEventId) {
    if (!rawData) return;
    let ev;
    try {
      ev = JSON.parse(rawData);
    } catch (_) {
      return;
    }
    if (!ev || typeof ev !== 'object') return;
    if (ev.seq && Number.isFinite(Number(ev.seq))) {
      this.lastSeq = Math.max(this.lastSeq, Number(ev.seq));
    } else if (lastEventId && Number.isFinite(Number(lastEventId))) {
      this.lastSeq = Math.max(this.lastSeq, Number(lastEventId));
    }

    this.eventLog.push(ev);
    if (this.eventLog.length > MAX_EVENT_BUFFER) {
      const drop = this.eventLog.length - MAX_EVENT_BUFFER;
      this.eventLog.splice(0, drop);
      this.playheadIdx = Math.max(-1, this.playheadIdx - drop);
    }

    const evType = String(ev.type || '');
    if (
      evType === 'replay.packed' ||
      evType === 'catalog.updated' ||
      evType === 'session.finished' ||
      evType === 'run.completed' ||
      evType === 'run.finished'
    ) {
      this.onCatalogChange(ev);
    }

    if (!this.paused) {
      this._applyEvent(ev);
      this.playheadIdx = this.eventLog.length - 1;
      this.onUpdate(this.getSnapshot());
    }
    this.onStatus(this.getStatus());
  }

  _ensureTarget(tic, init = {}) {
    const key = String(tic || 'LIVE_TARGET');
    if (!this.liveTargetsMap.has(key)) {
      const t = normalizeTarget({
        ticId: key,
        label: init.label || `TIC ${key}`,
        status: 'NULL',
        star: {
          teff: init.teff ?? null,
          radiusRsun: init.rad ?? null,
          tmag: init.tmag ?? null,
          distPc: init.dist ?? null,
          raDeg: init.ra ?? null,
          decDeg: init.dec ?? null,
        },
        sectors: [],
        passes: [],
        edgeCaseFlags: [],
        narrative: [],
      });
      this.liveTargetsMap.set(key, t);
      this.liveRun.targets = Array.from(this.liveTargetsMap.values());
    }
    this.activeTargetTic = key;
    return this.liveTargetsMap.get(key);
  }

  _applyEvent(ev) {
    const type = String(ev.type || '');
    const p = ev.payload || {};
    const tic = ev.targetTic || p.tic || this.activeTargetTic;

    if (ev.runId) this.liveRun.runId = ev.runId;

    switch (type) {
      case 'session.started':
        this.liveRun.title = `LIVE · ${p.batchTag || p.scriptName || 'TESS Worker'}`;
        this.liveRun.pipelineVersion = p.scriptName || 'live';
        this.liveRun.codeSha256 = p.scriptSha256 || '';
        this.stageIdx = STAGE_INDEX.QUEUE;
        this._pushLog('SESSION', `Worker started (${p.mode || 'local'}, cohort=${p.cohortSize ?? '—'})`, 'pass');
        break;

      case 'motive.queue':
        this.stageIdx = STAGE_INDEX.QUEUE;
        this._pushLog('QUEUE', `Next kind: ${p.nextKind || 'DISCOVERY'} (${p.reason || 'ready'})`);
        break;

      case 'motive.claim':
      case 'motive.lease_renewed':
        this.stageIdx = STAGE_INDEX.CLAIM;
        if (p.expiresAt) this.leaseExpiresAt = p.expiresAt;
        this._pushLog('LEASE', `Epoch ${p.leaseEpoch ?? '—'} ${type === 'motive.claim' ? 'claimed' : 'renewed'}`, 'pass');
        break;

      case 'motive.intent_declared':
        this.stageIdx = STAGE_INDEX.INTENT;
        this._pushLog('INTENT', `Protocol locked: ${p.purpose || 'EXPLORATORY'} · ${(p.targetTics || []).length} targets`, 'pass');
        break;

      case 'target.started': {
        const tgt = this._ensureTarget(tic, p);
        this.stageIdx = STAGE_INDEX.MAST_DL;
        this._pushLog('TARGET', `Started ${tgt.label} (${p.index ?? '?'}/${p.total ?? '?'})`);
        break;
      }

      case 'mast.download_progress':
        this.stageIdx = STAGE_INDEX.MAST_DL;
        if (p.status === 'COMPLETE') {
          this._pushLog('MAST', `Sector ${p.sector} ${p.kind || 'lc'} ${p.cached ? 'CACHED' : 'DOWNLOADED'}`);
        }
        break;

      case 'fits.verified': {
        const tgt = this._ensureTarget(tic, p);
        this.stageIdx = STAGE_INDEX.FITS_HASH;
        Object.assign(tgt.star, {
          teff: p.teff ?? tgt.star.teff,
          radiusRsun: p.rad ?? tgt.star.radiusRsun,
          logg: p.logg ?? tgt.star.logg,
          tmag: p.tmag ?? tgt.star.tmag,
          raDeg: p.ra ?? tgt.star.raDeg,
          decDeg: p.dec ?? tgt.star.decDeg,
          crowdsap: p.crowdsap ?? tgt.star.crowdsap,
          flfrcsap: p.flfrcsap ?? tgt.star.flfrcsap,
        });
        let sec = tgt.sectors.find((s) => s.sector === p.sector);
        if (!sec) {
          sec = {
            sector: p.sector, camera: p.camera, ccd: p.ccd, uri: p.uri || null, sha256: p.sha256,
            exposureDays: p.exposureDays ?? null, crowdsap: p.crowdsap, flfrcsap: p.flfrcsap,
            rotP: p.rotP ?? null, aperture11x11: p.apertureMask11x11 || p.aperture11x11 || null,
            funnel: p.funnel || null, qualityBits: p.qualityBits || null,
            fitsHeaders: p.fitsHeaders || null, lightcurve: p.lightcurve || null,
          };
          tgt.sectors.push(sec);
        } else {
          Object.assign(sec, {
            camera: p.camera ?? sec.camera, ccd: p.ccd ?? sec.ccd, uri: p.uri ?? sec.uri,
            sha256: p.sha256 ?? sec.sha256, exposureDays: p.exposureDays ?? sec.exposureDays,
            crowdsap: p.crowdsap ?? sec.crowdsap, flfrcsap: p.flfrcsap ?? sec.flfrcsap,
            rotP: p.rotP ?? sec.rotP,
            aperture11x11: p.apertureMask11x11 || p.aperture11x11 || sec.aperture11x11,
            funnel: p.funnel || sec.funnel, qualityBits: p.qualityBits || sec.qualityBits,
            fitsHeaders: p.fitsHeaders || sec.fitsHeaders, lightcurve: p.lightcurve || sec.lightcurve,
          });
        }
        tgt.sectors.sort((a, b) => (a.sector || 0) - (b.sector || 0));
        this._pushLog('FITS', `S${p.sector} verified CAM ${p.camera ?? '?'} CCD ${p.ccd ?? '?'} SHA ${String(p.sha256 || '').slice(0, 10)}`, 'pass');
        break;
      }

      case 'preprocess.mask': {
        const tgt = this._ensureTarget(tic);
        this.stageIdx = STAGE_INDEX.EDGE_TRIM;
        const sec = tgt.sectors.find((s) => s.sector === p.sector);
        if (sec) {
          sec.funnel = {
            raw: p.totalCadences ?? 0,
            finitePos: p.totalCadences ?? 0,
            qualityZero: p.q0Cadences ?? 0,
            edgeTrimmed: p.afterEdgeTrim ?? 0,
            flareClipped: p.afterFlareClip ?? 0,
          };
        }
        this._pushLog('PREPROC', `S${p.sector} kept ${p.afterFlareClip ?? '—'} / ${p.totalCadences ?? '—'} cadences`);
        break;
      }

      case 'preprocess.detrend':
        this.stageIdx = STAGE_INDEX.DETREND;
        this._pushLog('DETREND', `S${p.sector} ${p.windowDays ?? 0.6}d median · OOT σ=${p.ootSigmaPpm ?? '—'} ppm`);
        break;

      case 'preprocess.rot_prewhite': {
        const tgt = this._ensureTarget(tic);
        this.stageIdx = STAGE_INDEX.ROT_PW;
        tgt.rotationSpectrum = {
          periods: Array.isArray(p.periods) && p.periods.length ? p.periods : [0.2, 0.5, p.rotPeriodDays || 1.0, 2.0, 2.5],
          power: Array.isArray(p.power) && p.power.length ? p.power : [0.02, 0.04, p.maxLsPower || 0.05, 0.03, 0.02],
          peakPeriod: p.rotPeriodDays ?? null,
          peakPower: p.maxLsPower ?? 0,
          triggered: Boolean(p.triggered),
        };
        if (p.triggered) {
          this._pushLog('ROT_PW', `Fast rotator triggered: P_rot=${p.rotPeriodDays}d (power ${p.maxLsPower})`, 'warn');
        }
        break;
      }

      case 'bls.pass_started':
      case 'bls.pass_result': {
        const tgt = this._ensureTarget(tic);
        this.stageIdx = STAGE_INDEX.BLS_SCAN;
        if (type === 'bls.pass_result') {
          const idx = (p.passIndex ?? 1) - 1;
          tgt.passes[idx] = {
            ...(tgt.passes[idx] || {}),
            pass: p.passIndex ?? (idx + 1),
            status: p.status || tgt.passes[idx]?.status || 'NULL',
            periodDays: p.P,
            epochBjdTdb: p.T0,
            durationHours: p.durH,
            snr: p.blsSnr,
            sde: p.sde,
            blsCurve: p.blsCurve || tgt.passes[idx]?.blsCurve || null,
            phaseFold: p.phaseFold || tgt.passes[idx]?.phaseFold || null,
            individualTransits: p.individualTransits || tgt.passes[idx]?.individualTransits || null,
          };
          this._pushLog('BLS', `Pass ${p.passIndex}: P=${Number(p.P || 0).toFixed(4)}d · SNR=${Number(p.blsSnr || 0).toFixed(1)} · SDE=${Number(p.sde || 0).toFixed(1)}`);
        }
        break;
      }

      case 'vet.result': {
        const tgt = this._ensureTarget(tic);
        this.stageIdx = STAGE_INDEX.VET_8GATE;
        const idx = (p.passIndex ?? 1) - 1;
        tgt.passes[idx] = {
          ...(tgt.passes[idx] || { pass: idx + 1 }),
          depthPpm: p.dep,
          depthErrPpm: p.derr,
          snr: p.snr ?? tgt.passes[idx]?.snr,
          nTransits: p.nTr,
          maxSingleFrac: p.mFrac,
          sectorsGe2: p.secGe2,
          vetting: {
            oddEven: p.oe ? { status: p.oe.st, sigma: p.oe.sig, oddPpm: p.oe.odd, evenPpm: p.oe.even } : null,
            secondary: p.sec ? { status: p.sec.st, sigma: p.sec.sig, ratio: p.sec.rat } : null,
            flatness: p.flat ? { status: p.flat.st, sigma: p.flat.sig, ratio: p.flat.rat } : null,
            sap: p.sap ? { status: p.sap.st, ratio: p.sap.rat } : null,
            centroid: p.cen ? { status: p.cen.st, shiftPx: p.cen.px, sigma: p.cen.sig } : null,
            perSector: p.perSector || null,
            physical: p.physical || null,
          },
        };
        this._pushLog('VET', `Pass ${p.passIndex}: dep=${Math.round(p.dep || 0)} ppm · SNR=${Number(p.snr || 0).toFixed(2)}`);
        break;
      }

      case 'target.classified': {
        const tgt = this._ensureTarget(tic);
        this.stageIdx = STAGE_INDEX.REPORT;
        tgt.status = p.status || 'NULL';
        tgt.classification = p.motiveClass || 'no-signal';
        if (Array.isArray(p.failReasons) && p.failReasons.length > 0) {
          tgt.edgeCaseFlags = Array.from(new Set([...tgt.edgeCaseFlags, ...p.failReasons]));
        }
        this._pushLog('VERDICT', `${tgt.label} → ${tgt.status} (${tgt.classification})`, tgt.status === 'PROMISING' ? 'pass' : tgt.status === 'FALSE_POSITIVE' ? 'fail' : '');
        break;
      }

      case 'agent.thought':
        this._pushLog(p.stage || 'AGENT', `${p.title ? p.title + ': ' : ''}${p.text || ''}`);
        break;

      default:
        if (type) this._pushLog(type.split('.')[0].toUpperCase(), JSON.stringify(p).slice(0, 120));
        break;
    }
  }

  _pushLog(stage, msg, tone = '') {
    const ts = new Date().toTimeString().slice(0, 8);
    this.logs.push({ ts, stage, msg, tone });
    if (this.logs.length > 200) this.logs.shift();
  }

  getSnapshot() {
    const target = this.activeTargetTic ? this.liveTargetsMap.get(this.activeTargetTic) : null;
    const targets = this.liveRun.targets || [];
    const targetIdx = target ? targets.findIndex((t) => t.ticId === target.ticId) : 0;
    const visited = targets
      .filter((t) => Number.isFinite(Number(t.star?.raDeg)) && Number.isFinite(Number(t.star?.decDeg)))
      .map((t) => ({
        ticId: t.ticId,
        label: t.label,
        raDeg: Number(t.star.raDeg),
        decDeg: Number(t.star.decDeg),
        distPc: Number.isFinite(Number(t.star?.distPc)) ? Number(t.star.distPc) : null,
        status: t.status,
      }));

    return {
      mode: 'LIVE',
      playing: !this.paused,
      speed: 1,
      selectedScope: this.liveRun.runId,
      runIdx: 0,
      runCount: 1,
      targetIdx: Math.max(0, targetIdx),
      stageIdx: this.stageIdx,
      stage: PIPELINE_STAGES[this.stageIdx] || PIPELINE_STAGES[0],
      stageProgress: 1,
      run: this.liveRun,
      target,
      visited,
      liveLogs: this.logs,
      leaseExpiresAt: this.leaseExpiresAt,
      counts: {
        currentTargetNumber: Math.max(1, targetIdx + 1),
        totalTargets: Math.max(1, targets.length),
        fraction: targets.length > 0 ? (targetIdx + 1) / targets.length : 0,
      },
    };
  }
}

function createEmptyLiveRun() {
  return {
    format: 'exoplanet.run.v1',
    runId: 'live_stream',
    order: 999,
    title: 'LIVE SSE TELEMETRY STREAM (/api/events)',
    taskKind: 'LIVE',
    pipelineVersion: 'live',
    codeSha256: '',
    utc: new Date().toISOString(),
    motive: {
      protocolVersion: 'motive.exoplanet.evidence.v1',
      checkingScope: 'STRUCTURE_ONLY',
      scientificStatus: 'NOT_VALIDATED',
      hypothesisLinked: false,
      summary: 'Awaiting live SSE telemetry events from /api/events.',
      limitations: [],
      nextSteps: [],
    },
    targets: [],
  };
}
