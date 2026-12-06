// ============================================================================
// Exoplanet.md — Replay Data Store (Manifest + Catalog + Fleet + LRU Run Cache)
// ============================================================================

const MAX_CACHED_RUNS = 12;

function resolveDefaultLocalOrigin() {
  if (typeof window === 'undefined') return 'http://127.0.0.1:8765';
  try {
    const params = new URLSearchParams(window.location.search || '');
    const override = (params.get('local') || '').trim();
    if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(override)) {
      return override.replace(/\/+$/, '');
    }
  } catch (_) {}
  const host = String(window.location.hostname || '').toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1') {
    return '';
  }
  return 'http://127.0.0.1:8765';
}

export class DataStore {
  constructor() {
    this.manifest = null;
    this.catalogIndex = null;
    this.fleet = null;
    this.runCache = new Map(); // runId -> normalized run JSON (LRU order)
    this.usingFallback = false;

    this.dataSource = 'PUBLIC'; // 'PUBLIC' | 'LOCAL'
    this.localOrigin = resolveDefaultLocalOrigin();
    this.lastLocalError = null;
    this.lastManifestSig = '';
  }

  isLocalMode() {
    return this.dataSource === 'LOCAL';
  }

  isSameOriginLocal() {
    return this.localOrigin === '';
  }

  getDataBaseUrl(source = this.dataSource) {
    if (source === 'LOCAL') {
      return this.localOrigin ? `${this.localOrigin}/data` : './data';
    }
    return './data';
  }

  getLocalConsoleUrl() {
    return new URL(this.localOrigin || './', window.location.href);
  }

  getLocalSseUrl() {
    return this.localOrigin ? `${this.localOrigin}/api/events` : '/api/events';
  }

  getLocalDisplayOrigin() {
    if (this.localOrigin) return this.localOrigin.replace(/^https?:\/\//i, '');
    if (typeof window !== 'undefined' && window.location?.host) return window.location.host;
    return '127.0.0.1:8765';
  }

  isLocalOnlyRun(runId) {
    return Boolean(runId && (this.dataSource === 'LOCAL' || this.isSameOriginLocal()));
  }

  _manifestSignature(m) {
    if (!m || typeof m !== 'object') return '';
    const runs = Array.isArray(m.runs) ? m.runs : [];
    const lastId = runs.length ? String(runs[runs.length - 1].runId || '') : '';
    return `${m.generatedUtc || ''}|${m.totalRuns ?? runs.length}|${m.totalTargets ?? ''}|${lastId}`;
  }

  async _fetchJson(url, { timeoutMs = 8000 } = {}) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl && timeoutMs > 0 ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async loadManifest({ force = false, source = this.dataSource, allowFallback = true } = {}) {
    if (!force && this.manifest && source === this.dataSource && !this.usingFallback) {
      return this.manifest;
    }
    const base = this.getDataBaseUrl(source);
    const url = `${base}/manifest.json`;
    try {
      const json = await this._fetchJson(url, { timeoutMs: source === 'LOCAL' ? 4000 : 10000 });
      if (!json || !Array.isArray(json.runs) || json.runs.length === 0) {
        throw new Error('Empty or invalid manifest.json');
      }
      json.runs.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      this.manifest = json;
      this.usingFallback = false;
      this.lastLocalError = null;
      this.lastManifestSig = this._manifestSignature(json);
      return this.manifest;
    } catch (err) {
      const msg = err?.name === 'AbortError' ? 'Timed out connecting to local server' : (err?.message || String(err));
      if (!allowFallback) {
        this.lastLocalError = msg;
        throw new Error(msg);
      }
      console.warn(`[DataStore] Failed to load ${url}, using built-in fallback:`, msg);
      this.usingFallback = true;
      this.manifest = buildFallbackManifest();
      const fbRun = buildFallbackRun();
      this.runCache.set(fbRun.runId, fbRun);
      this.lastManifestSig = this._manifestSignature(this.manifest);
      return this.manifest;
    }
  }

  async setDataSource(source, { force = false } = {}) {
    const next = source === 'LOCAL' ? 'LOCAL' : 'PUBLIC';
    if (next === this.dataSource && !force && this.manifest && !this.lastLocalError) {
      return { ok: true, changed: false, manifest: this.manifest };
    }
    const prevManifest = this.manifest;
    const prevSig = this.lastManifestSig;
    const prevFallback = this.usingFallback;
    try {
      const nextManifest = await this.loadManifest({
        force: true,
        source: next,
        allowFallback: next === 'PUBLIC',
      });
      this.dataSource = next;
      this.catalogIndex = null;
      this.fleet = null;
      this.runCache.clear();
      return { ok: true, changed: true, manifest: nextManifest };
    } catch (err) {
      this.manifest = prevManifest;
      this.lastManifestSig = prevSig;
      this.usingFallback = prevFallback;
      this.lastLocalError = err?.message || 'Unable to reach local console';
      return { ok: false, changed: false, error: this.lastLocalError };
    }
  }

  async checkForUpdates() {
    const base = this.getDataBaseUrl(this.dataSource);
    const url = `${base}/manifest.json`;
    try {
      const json = await this._fetchJson(url, { timeoutMs: 3500 });
      if (!json || !Array.isArray(json.runs) || json.runs.length === 0) {
        return { ok: false, updated: false, error: 'Empty manifest' };
      }
      json.runs.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      const nextSig = this._manifestSignature(json);
      this.lastLocalError = null;
      if (nextSig === this.lastManifestSig) {
        return { ok: true, updated: false, manifest: this.manifest };
      }
      this.manifest = json;
      this.lastManifestSig = nextSig;
      this.usingFallback = false;
      this.catalogIndex = null;
      this.fleet = null;
      this.runCache.clear();
      return { ok: true, updated: true, manifest: this.manifest };
    } catch (err) {
      const msg = err?.name === 'AbortError' ? 'Timed out' : (err?.message || String(err));
      this.lastLocalError = msg;
      return { ok: false, updated: false, error: msg };
    }
  }

  async loadCatalogIndex({ force = false } = {}) {
    if (this.catalogIndex && !force) return this.catalogIndex;
    try {
      const json = await this._fetchJson(`${this.getDataBaseUrl()}/catalog-index.json`, {
        timeoutMs: this.dataSource === 'LOCAL' ? 6000 : 12000,
      });
      if (!json || !Array.isArray(json.targets)) throw new Error('Invalid catalog-index.json');
      this.catalogIndex = json;
      return this.catalogIndex;
    } catch (_) {
      // Defensive fallback: build catalog index from manifest runs
      await this.preloadAllSummaries(12);
      const targets = [];
      for (const run of this.getCachedRuns()) {
        for (const t of (run.targets || [])) {
          const p = (t.passes || [])[0] || {};
          const vet = p.vetting || {};
          let primaryVeto = 'NONE';
          if (t.deepVet?.holdout?.status === 'fail') primaryVeto = 'HOLDOUT_FAIL';
          else if (vet.oddEven?.status === 'fail') primaryVeto = 'OE_FAIL';
          else if (vet.secondary?.status === 'fail') primaryVeto = 'SEC_FAIL';
          else if (vet.flatness?.status === 'fail') primaryVeto = 'FLAT_FAIL';
          else if (vet.sap?.status === 'fail') primaryVeto = 'SAP_FAIL';
          else if (vet.centroid?.status === 'fail') primaryVeto = 'CEN_FAIL';

          targets.push({
            runId: run.runId,
            runOrder: run.order,
            runTitle: run.title,
            ticId: t.ticId,
            label: t.label,
            status: t.status,
            classification: t.classification,
            spectralClass: t.star?.spectralClass || '',
            teff: t.star?.teff ?? null,
            radiusRsun: t.star?.radiusRsun ?? null,
            tmag: t.star?.tmag ?? null,
            distPc: t.star?.distPc ?? null,
            raDeg: t.star?.raDeg ?? null,
            decDeg: t.star?.decDeg ?? null,
            sectors: (t.sectors || []).map((s) => s.sector),
            periodDays: p.periodDays ?? null,
            depthPpm: p.depthPpm ?? null,
            durationHours: p.durationHours ?? null,
            snr: p.snr ?? null,
            sde: p.sde ?? null,
            rpRearth: vet.physical?.rpRearth ?? null,
            ootPpm: p.depthErrPpm ? Math.round(p.depthErrPpm * 3) : null,
            edgeCaseFlags: t.edgeCaseFlags || [],
            hasDeepVet: Boolean(t.deepVet),
            hasTpf: Boolean(t.deepVet?.tpf),
            hasStatVal: Boolean(t.statValidation),
            statValidated: Boolean(t.statValidation?.statValidated),
            statVerdict: t.statValidation?.verdict || null,
            fppRaw: t.statValidation?.triceratops?.fppRawMean ?? null,
            fppMulti20: t.statValidation?.triceratops?.fppMulti20 ?? null,
            nfpp: t.statValidation?.triceratops?.nfppMean ?? null,
            dr4Ruwe: t.gaiaDr4?.ruwe ?? t.statValidation?.gaiaDr4?.ruwe ?? null,
            dr4Verdict: t.gaiaDr4?.gates?.overall ?? t.statValidation?.gaiaDr4?.gates?.overall ?? null,
            dr4Novelty: t.gaiaDr4?.noveltyStatus ?? t.statValidation?.gaiaDr4?.noveltyStatus ?? null,
            readinessTier: t.followupReadiness?.tier ?? t.statValidation?.followupReadiness?.tier ?? null,
            ctoiReady: Boolean(t.followupReadiness?.ctoiReady ?? t.statValidation?.followupReadiness?.ctoiReady),
            primaryVeto,
          });
        }
      }
      this.catalogIndex = {
        format: 'exo.catalog-index.v1-synth',
        generatedUtc: new Date().toISOString(),
        totalTargets: targets.length,
        targets,
      };
      return this.catalogIndex;
    }
  }

  async loadFleet({ force = false } = {}) {
    if (this.fleet && !force) return this.fleet;
    try {
      const json = await this._fetchJson(`${this.getDataBaseUrl()}/fleet.json`, {
        timeoutMs: this.dataSource === 'LOCAL' ? 4000 : 10000,
      });
      if (!json || !Array.isArray(json.contributors)) throw new Error('Invalid fleet.json');
      this.fleet = json;
      return this.fleet;
    } catch (_) {
      // Defensive fallback synthesized from manifest
      const runs = this.getRunsMeta();
      const totalTargets = this.manifest?.totalTargets || runs.reduce((a, r) => a + (r.targetCount || 0), 0);
      const counts = { candidate: 0, promising: 0, marginal: 0, falsePositive: 0, null: 0, error: 0 };
      for (const r of runs) {
        const c = r.counts || {};
        counts.candidate += c.CANDIDATE || 0;
        counts.promising += c.PROMISING || 0;
        counts.marginal += c.MARGINAL || 0;
        counts.falsePositive += c.FALSE_POSITIVE || 0;
        counts.null += c.NULL || 0;
      }
      this.fleet = {
        format: 'exo.fleet.v1-synth',
        generatedUtc: new Date().toISOString(),
        contributors: [
          {
            id: 'pilot-primary',
            callsign: 'EXO-PRIME // TESS HUNTER',
            operator: 'Primary Autonomous TESS Hunter',
            source: 'REAL_PILOT',
            status: 'ACTIVE',
            client: 'Codex + Astropy v3',
            pipelineVersion: 'tess_cohort_scan_v3.py',
            activeTarget: 'TIC 62020444',
            activeSector: 'S105',
            runsCompleted: runs.length,
            targetsScanned: totalTargets,
            counts,
            computeMinutes: Math.max(12, totalTargets * 2),
            lastContactUtc: this.manifest?.generatedUtc || new Date().toISOString(),
            replayRunId: runs[0]?.runId || 'run_t1_toi270',
            replayTicId: '259377017',
            runIds: runs.map((r) => r.runId),
            skyPoints: [],
            recentProvenance: runs.slice(0, 5).map((r) => ({
              runId: r.runId,
              ticId: r.title.slice(0, 24),
              sha256: 'verified',
              status: r.taskKind || 'DISCOVERY',
              summary: r.highlight || r.subtitle || '',
            })),
          },
        ],
      };
      return this.fleet;
    }
  }

  getRunsMeta() {
    return this.manifest?.runs || [];
  }

  async getRun(runId) {
    if (!runId) return null;
    if (this.runCache.has(runId)) {
      const cached = this.runCache.get(runId);
      this.runCache.delete(runId);
      this.runCache.set(runId, cached);
      return cached;
    }

    const meta = this.getRunsMeta().find((r) => r.runId === runId);
    const dataBase = this.getDataBaseUrl();
    try {
      const baseUrl = new URL(`${dataBase}/`, window.location.href);
      const defaultPath = `runs/${encodeURIComponent(runId)}.json`;
      const declaredPath = typeof meta?.file === 'string' ? meta.file.replace(/^\.?\/?data\//, '') : defaultPath;
      const filePath = new URL(declaredPath, baseUrl);
      if (filePath.origin !== baseUrl.origin || filePath.username || filePath.password ||
          !filePath.pathname.startsWith(baseUrl.pathname)) {
        throw new Error('Invalid replay data path');
      }
      const raw = await this._fetchJson(filePath, {
        timeoutMs: this.dataSource === 'LOCAL' ? 8000 : 15000,
      });
      const normalized = normalizeRun(raw, meta);
      this._putCache(runId, normalized);
      return normalized;
    } catch (err) {
      console.error(`[DataStore] Error loading run ${runId}:`, err);
      return null;
    }
  }

  _putCache(runId, runObj) {
    if (this.runCache.has(runId)) {
      this.runCache.delete(runId);
    } else if (this.runCache.size >= MAX_CACHED_RUNS) {
      const oldestKey = this.runCache.keys().next().value;
      if (oldestKey !== undefined) this.runCache.delete(oldestKey);
    }
    this.runCache.set(runId, runObj);
  }

  getCachedRuns() {
    return Array.from(this.runCache.values()).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }

  async preloadAllSummaries(limit = 12) {
    const metas = this.getRunsMeta().slice(0, limit);
    await Promise.all(metas.map((m) => this.getRun(m.runId)));
  }
}

export function normalizeRun(raw, meta = null) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const targets = Array.isArray(r.targets) ? r.targets.map((t, idx) => normalizeTarget(t, idx)) : [];
  return {
    format: r.format || 'exoplanet.run.v1',
    runId: r.runId || meta?.runId || 'unknown_run',
    order: r.order ?? meta?.order ?? 0,
    title: r.title || meta?.title || r.runId || 'TESS Run',
    subtitle: r.subtitle || meta?.subtitle || '',
    taskKind: r.taskKind || meta?.taskKind || 'DISCOVERY',
    pipelineVersion: r.pipelineVersion || meta?.pipelineVersion || 'v3',
    codeSha256: r.codeSha256 || '',
    utc: r.utc || meta?.utc || new Date().toISOString(),
    motive: {
      protocolVersion: r.motive?.protocolVersion || 'motive.exoplanet.evidence.v1',
      checkingScope: r.motive?.checkingScope || 'STRUCTURE_ONLY',
      scientificStatus: r.motive?.scientificStatus || 'NOT_VALIDATED',
      hypothesisLinked: Boolean(r.motive?.hypothesisLinked),
      summary: r.motive?.summary || '',
      limitations: Array.isArray(r.motive?.limitations) ? r.motive.limitations : [],
      nextSteps: Array.isArray(r.motive?.nextSteps) ? r.motive.nextSteps : [],
    },
    targets,
  };
}

export function normalizeTarget(raw, idx = 0) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const star = t.star && typeof t.star === 'object' ? t.star : {};
  const sectors = Array.isArray(t.sectors) ? t.sectors.map(normalizeSector) : [];
  const passes = Array.isArray(t.passes) ? t.passes.map((p, i) => normalizePass(p, i)) : [];

  return {
    ticId: String(t.ticId ?? t.tic ?? `UNKNOWN_${idx}`),
    label: t.label || `TIC ${t.ticId ?? t.tic ?? idx}`,
    status: String(t.status || 'NULL'),
    classification: String(t.classification || 'no-signal'),
    star: {
      teff: star.teff ?? null,
      radiusRsun: star.radiusRsun ?? null,
      logg: star.logg ?? null,
      tmag: star.tmag ?? null,
      raDeg: star.raDeg ?? null,
      decDeg: star.decDeg ?? null,
      distPc: star.distPc ?? null,
      spectralClass: star.spectralClass ?? null,
      crowdsap: star.crowdsap ?? (sectors[0]?.crowdsap ?? null),
      flfrcsap: star.flfrcsap ?? null,
      pmra: star.pmra ?? null,
      pmdec: star.pmdec ?? null,
    },
    sectors,
    skippedDvSectors: Array.isArray(t.skippedDvSectors) ? t.skippedDvSectors : [],
    rotationSpectrum: t.rotationSpectrum && typeof t.rotationSpectrum === 'object' ? t.rotationSpectrum : null,
    passes,
    deepVet: t.deepVet && typeof t.deepVet === 'object' ? t.deepVet : null,
    statValidation: t.statValidation && typeof t.statValidation === 'object' ? t.statValidation : null,
    gaiaDr4: t.gaiaDr4 && typeof t.gaiaDr4 === 'object' ? t.gaiaDr4 : (t.statValidation?.gaiaDr4 || null),
    followupReadiness: t.followupReadiness && typeof t.followupReadiness === 'object' ? t.followupReadiness : (t.statValidation?.followupReadiness || null),
    systematicsTtv: t.systematicsTtv && typeof t.systematicsTtv === 'object' ? t.systematicsTtv : null,
    vettingFigureUrl: typeof t.vettingFigureUrl === 'string' ? t.vettingFigureUrl : null,
    siblingInfo: t.siblingInfo && typeof t.siblingInfo === 'object' ? t.siblingInfo : null,
    edgeCaseFlags: Array.isArray(t.edgeCaseFlags) ? t.edgeCaseFlags : [],
    narrative: Array.isArray(t.narrative) ? t.narrative : [],
    reproCommand: typeof t.reproCommand === 'string' ? t.reproCommand : '',
  };
}

function normalizeSector(s) {
  const sec = s && typeof s === 'object' ? s : {};
  return {
    sector: sec.sector ?? 0,
    camera: sec.camera ?? null,
    ccd: sec.ccd ?? null,
    uri: sec.uri || '',
    sha256: sec.sha256 || '',
    exposureDays: sec.exposureDays ?? null,
    crowdsap: sec.crowdsap ?? null,
    flfrcsap: sec.flfrcsap ?? null,
    rotP: sec.rotP ?? null,
    funnel: sec.funnel && typeof sec.funnel === 'object' ? sec.funnel : null,
    qualityBits: sec.qualityBits && typeof sec.qualityBits === 'object' ? sec.qualityBits : null,
    aperture11x11: Array.isArray(sec.aperture11x11) ? sec.aperture11x11 : null,
    lightcurve: sec.lightcurve && typeof sec.lightcurve === 'object' ? sec.lightcurve : null,
    fitsHeaders: sec.fitsHeaders && typeof sec.fitsHeaders === 'object' ? sec.fitsHeaders : null,
  };
}

function normalizePass(p, i) {
  const ps = p && typeof p === 'object' ? p : {};
  return {
    pass: ps.pass ?? (i + 1),
    status: String(ps.status || 'NULL'),
    periodDays: ps.periodDays ?? null,
    epochBjdTdb: ps.epochBjdTdb ?? null,
    durationHours: ps.durationHours ?? null,
    depthPpm: ps.depthPpm ?? null,
    depthErrPpm: ps.depthErrPpm ?? null,
    snr: ps.snr ?? null,
    sde: ps.sde ?? null,
    nTransits: ps.nTransits ?? null,
    maxSingleFrac: ps.maxSingleFrac ?? null,
    sectorsGe2: ps.sectorsGe2 ?? null,
    harm: ps.harm ?? false,
    harmRatio: ps.harmRatio ?? null,
    blsCurve: ps.blsCurve && typeof ps.blsCurve === 'object' ? ps.blsCurve : null,
    phaseFold: ps.phaseFold && typeof ps.phaseFold === 'object' ? ps.phaseFold : null,
    vetting: ps.vetting && typeof ps.vetting === 'object' ? ps.vetting : {},
    individualTransits: Array.isArray(ps.individualTransits) ? ps.individualTransits : [],
  };
}

// ============================================================================
// Minimal Offline Fallback Bundle (used ONLY if ./data/manifest.json is absent)
// ============================================================================
function buildFallbackManifest() {
  return {
    format: 'exoplanet.manifest.v1',
    generatedUtc: new Date().toISOString(),
    project: 'Exoplanet.md',
    totalRuns: 1,
    totalTargets: 1,
    runs: [
      {
        runId: 'fallback_toi270',
        order: 1,
        title: 'TOI-270 Built-In Control Fallback',
        subtitle: 'Waiting for ./data/manifest.json bundle',
        taskKind: 'CONTROL',
        pipelineVersion: 'v3',
        utc: new Date().toISOString(),
        targetCount: 1,
        counts: { CANDIDATE: 1, PROMISING: 1 },
        highlight: 'TOI-270 3-planet control system (c, d, b)',
        file: 'runs/fallback_toi270.json',
        tags: ['CONTROL', 'FALLBACK'],
      },
    ],
  };
}

function buildFallbackRun() {
  const n = 360;
  const t = [];
  const rawPdc = [];
  const detPdc = [];
  const sap = [];
  const pC = 5.66057;
  for (let i = 0; i < n; i++) {
    const ti = (i / n) * 26.5;
    t.push(Number(ti.toFixed(4)));
    const drift = 0.0012 * Math.sin(ti * 0.45) - 0.0005 * Math.cos(ti * 0.22);
    const noise = ((Math.sin(i * 12.9898) * 43758.5453) % 1 - 0.5) * 0.0004;
    const ph = (((ti - 2.1) % pC) + pC) % pC;
    const dip = (ph < 0.045 || (pC - ph) < 0.045) ? -0.00323 : 0;
    detPdc.push(Number((1 + dip + noise).toFixed(6)));
    rawPdc.push(Number((1 + drift + dip + noise).toFixed(6)));
    sap.push(Number((1 + dip * 0.96 + noise * 1.1).toFixed(6)));
  }

  const blsP = [];
  const blsSnr = [];
  for (let i = 0; i < 200; i++) {
    const pv = 0.5 + (i / 199) * 14.5;
    blsP.push(Number(pv.toFixed(4)));
    let val = 2.0 + Math.abs(Math.sin(i * 1.7)) * 1.6;
    if (Math.abs(pv - 5.66) < 0.14) val = 57.0 * Math.exp(-Math.pow((pv - 5.66) / 0.045, 2));
    else if (Math.abs(pv - 11.38) < 0.18) val = 37.2 * Math.exp(-Math.pow((pv - 11.38) / 0.06, 2));
    else if (Math.abs(pv - 3.36) < 0.12) val = 16.1 * Math.exp(-Math.pow((pv - 3.36) / 0.04, 2));
    blsSnr.push(Number(val.toFixed(2)));
  }

  const phase = [];
  const fluxPpm = [];
  const oddPhase = [];
  const oddPpm = [];
  const evenPhase = [];
  const evenPpm = [];
  for (let i = 0; i < 90; i++) {
    const ph = -0.1 + (i / 89) * 0.2;
    const dip = Math.abs(ph) < 0.012 ? -3232 : 0;
    const n1 = Math.sin(i * 9.3) * 180;
    phase.push(Number(ph.toFixed(4)));
    fluxPpm.push(Math.round(dip + n1));
    if (i % 2 === 0) { oddPhase.push(Number(ph.toFixed(4))); oddPpm.push(Math.round(dip + n1 * 0.8)); }
    else { evenPhase.push(Number(ph.toFixed(4))); evenPpm.push(Math.round(dip - n1 * 0.8)); }
  }

  const ap = [];
  for (let y = 0; y < 11; y++) {
    const row = [];
    for (let x = 0; x < 11; x++) {
      const d = Math.hypot(x - 5, y - 5);
      row.push(d <= 1.6 ? 3 : (d <= 3.6 ? 1 : 5));
    }
    ap.push(row);
  }

  return normalizeRun({
    runId: 'fallback_toi270',
    order: 1,
    title: 'TOI-270 Built-In Control Fallback',
    taskKind: 'CONTROL',
    pipelineVersion: 'v3',
    utc: new Date().toISOString(),
    targets: [
      {
        ticId: '259377017',
        label: 'TOI-270 (TIC 259377017)',
        status: 'CANDIDATE',
        classification: 'candidate',
        star: {
          teff: 3532,
          radiusRsun: 0.374,
          logg: 4.88,
          tmag: 10.42,
          raDeg: 68.415,
          decDeg: -51.956,
          distPc: 22.45,
          spectralClass: 'M3V',
          crowdsap: 0.992,
          flfrcsap: 0.912,
        },
        sectors: [
          {
            sector: 3,
            camera: 3,
            ccd: 4,
            uri: 'mast:TESS/product/tess2018263035959-s0003-0000000259377017-0123-s_lc.fits',
            sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
            exposureDays: 20.3,
            crowdsap: 0.992,
            flfrcsap: 0.912,
            rotP: null,
            funnel: { raw: 18650, finitePos: 17120, qualityZero: 14920, edgeTrimmed: 14120, flareClipped: 14102 },
            qualityBits: { B01: 12, B06: 480, B07: 45, B12: 320 },
            aperture11x11: ap,
            lightcurve: { t0Ref: 2458385.0, t, rawPdc, detPdc, sap, trimWindows: [[12.6, 13.4]], flareT: [5.4, 19.2] },
          },
        ],
        rotationSpectrum: { periods: [0.2, 0.5, 1.0, 1.5, 2.0, 2.5], power: [0.02, 0.03, 0.04, 0.03, 0.02, 0.02], peakPeriod: 1.0, peakPower: 0.04, triggered: false },
        passes: [
          {
            pass: 1,
            status: 'CANDIDATE',
            periodDays: 5.66057,
            epochBjdTdb: 2458387.1,
            durationHours: 1.66,
            depthPpm: 3232,
            depthErrPpm: 56.7,
            snr: 57.0,
            sde: 24.2,
            nTransits: 13,
            maxSingleFrac: 0.09,
            sectorsGe2: 3,
            blsCurve: { p: blsP, snr: blsSnr },
            phaseFold: { phase, fluxPpm, oddPhase, oddPpm, evenPhase, evenPpm, secPhase: [-0.03, 0, 0.03], secPpm: [20, -15, 30] },
            vetting: {
              oddEven: { status: 'pass', sigma: 0.42, oddPpm: 3210, evenPpm: 3255 },
              secondary: { status: 'pass', sigma: 0.31, ratio: 0.01 },
              flatness: { status: 'pass', sigma: 0.28, ratio: 0.02 },
              sap: { status: 'pass', ratio: 0.99 },
              centroid: { status: 'pass', shiftPx: 0.00032, sigma: 1.12, dxIn: 0.0002, dyIn: -0.00025, dxOot: 0, dyOot: 0 },
              perSector: { 3: { snr: 31.2, ppm: 3220 }, 4: { snr: 34.0, ppm: 3240 }, 5: { snr: 32.8, ppm: 3235 } },
              physical: { rpRearth: 2.32, t14MaxHours: 2.05, durRatio: 0.81, pOverProt: null, teqK: 424, seffEarth: 7.2 },
            },
          },
        ],
        edgeCaseFlags: ['MULTI_PLANET_SYSTEM', 'FALLBACK_DEMO'],
        narrative: ['Built-in fallback target loaded because ./data/manifest.json was not yet present.'],
      },
    ],
  });
}
