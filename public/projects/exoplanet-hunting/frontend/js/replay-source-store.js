// ============================================================================
// Exoplanet.md — Separate Public archive and Local bridge replay sources
// ============================================================================

import { DataStore, normalizeRun } from './data-store.js';
import { PUBLIC_REPLAY_IDS } from './public-replay-ids.js';

const LOOPBACK_BRIDGE = 'http://127.0.0.1:8765';
const PUBLIC_ARCHIVE = 'https://motive.md/projects/exoplanet-hunting/frontend/data';
const FALLBACK_RUN_ID = 'fallback_toi270';

function isLoopbackHost(hostname) {
  return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(String(hostname).toLowerCase());
}

function resolveDefaultLocalOrigin() {
  if (typeof window === 'undefined') return LOOPBACK_BRIDGE;
  try {
    const params = new URLSearchParams(window.location.search || '');
    const override = (params.get('local') || '').trim();
    if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(override)) {
      return override.replace(/\/+$/, '');
    }
  } catch (_) {}
  if (isLoopbackHost(window.location.hostname) && ['/', '/index.html'].includes(window.location.pathname)) {
    return '';
  }
  return LOOPBACK_BRIDGE;
}

function parseManifest(json, source) {
  if (!json || !Array.isArray(json.runs) || (source === 'PUBLIC' && json.runs.length === 0)) {
    throw new Error('Empty or invalid manifest.json');
  }
  const runs = json.runs.filter(run => run && typeof run.runId === 'string' && run.runId);
  if (runs.length !== json.runs.length) throw new Error('Invalid replay in manifest.json');
  runs.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  if (source === 'PUBLIC') {
    if (!runs.length) throw new Error('Invalid manifest.json');
    return { ...json, runs };
  }
  const localRuns = runs.filter(run => !PUBLIC_REPLAY_IDS.has(run.runId) && run.runId !== FALLBACK_RUN_ID);
  const localIds = new Set(localRuns.map(run => run.runId));
  return {
    ...json,
    runs: localRuns,
    totalRuns: localRuns.length,
    totalTargets: localRuns.reduce((total, run) => total + (Number(run.targetCount) || 0), 0),
    discoverySlugs: Object.fromEntries(Object.entries(json.discoverySlugs || {})
      .filter(([, entry]) => localIds.has(entry?.runId))),
  };
}

function scopeLocalFleet(fleet, runs, catalog, generatedUtc) {
  const available = new Set(runs.map(run => run.runId));
  const contributors = fleet.contributors.flatMap(contributor => {
    if (!contributor || contributor.isDemo || contributor.source === 'DEMO_FLEET') return [];
    const claimedIds = Array.isArray(contributor.runIds) ? contributor.runIds : [];
    const runIds = [...new Set(claimedIds.filter(id => available.has(id)))];
    if (!runIds.length) return [];
    const selected = new Set(runIds);
    const localRuns = runs.filter(run => selected.has(run.runId));
    const latest = localRuns.at(-1);
    const targets = (catalog?.targets || []).filter(target => selected.has(target.runId));
    const sectors = targets.flatMap(target => target.sectors || []);
    const counts = Object.create(null);
    for (const run of localRuns) {
      for (const [status, count] of Object.entries(run.counts || {})) {
        counts[status] = (counts[status] || 0) + (Number(count) || 0);
      }
    }
    const scopedEntries = entries => Array.isArray(entries) ? entries.filter(entry => selected.has(entry?.runId)) : [];
    const target = targets.find(row => row.runId === latest.runId);
    const provenanceHashes = scopedEntries(contributor.provenanceHashes);
    return [{
      id: contributor.id,
      codename: contributor.codename || contributor.callsign,
      operator: contributor.operator,
      client: contributor.client,
      source: contributor.source,
      region: contributor.region,
      status: contributor.status,
      pipelineVersion: latest.pipelineVersion,
      lastActiveUtc: latest.utc,
      latestTarget: target?.label || latest.title,
      latestRunId: latest.runId,
      replayRunId: latest.runId,
      replayTicId: target?.ticId || '',
      runIds,
      runsCompleted: runIds.length,
      targetsScanned: localRuns.reduce((total, run) => total + (Number(run.targetCount) || 0), 0),
      sectorsAnalyzed: sectors.length,
      uniqueSectors: new Set(sectors).size,
      counts,
      skyCoords: scopedEntries(contributor.skyCoords),
      ...(provenanceHashes.length ? { provenanceHashes } : { recentProvenance: scopedEntries(contributor.recentProvenance) }),
      submissions: scopedEntries(contributor.submissions),
    }];
  });
  return { format: 'exo.fleet.v1', generatedUtc, totalContributors: contributors.length,
    pilotRunCount: contributors.length, demoFleetCount: 0, contributors };
}

export class ReplaySourceStore extends DataStore {
  constructor() {
    super();
    this.localOrigin = resolveDefaultLocalOrigin();
    this._dataRevision = 0;
    this._manifestRequest = 0;
  }

  getDataBaseUrl(source = this.dataSource) {
    if (source === 'LOCAL') {
      return this.localOrigin ? `${this.localOrigin}/data` : './data';
    }
    return typeof window !== 'undefined' && isLoopbackHost(window.location.hostname) ? PUBLIC_ARCHIVE : './data';
  }

  resolveVettingFigureUrl(path) {
    if (typeof path !== 'string' || !/^data\/figures\/tic_\d+_vetting\.png$/.test(path)) return null;
    return new URL(`${this.getDataBaseUrl()}/${path.slice('data/'.length)}`, window.location.href).href;
  }

  isLocalOnlyRun(runId) {
    return Boolean(runId && this.isLocalMode());
  }

  isPublicRun(runId) {
    return PUBLIC_REPLAY_IDS.has(runId) || runId === FALLBACK_RUN_ID;
  }

  _manifestSignature(m) {
    if (!m || typeof m !== 'object') return '';
    const runs = Array.isArray(m.runs) ? m.runs : [];
    return `${m.generatedUtc || ''}|${m.totalRuns ?? runs.length}|${m.totalTargets ?? ''}|${runs.map(run => run.runId).join(',')}`;
  }

  _invalidateProjections() {
    this._dataRevision += 1;
    this.catalogIndex = null;
    this.fleet = null;
    this.runCache.clear();
  }

  _publicReader({ includeCachedRuns = false } = {}) {
    const reader = new DataStore();
    const base = this.getDataBaseUrl('PUBLIC');
    reader.getDataBaseUrl = () => base;
    reader._fetchJson = (url, options) => this._fetchJson(url, options);
    reader.manifest = this.manifest;
    if (includeCachedRuns) reader.runCache = new Map(this.runCache);
    return reader;
  }

  async loadManifest({ force = false, source = this.dataSource, allowFallback = true } = {}) {
    if (source !== this.dataSource) return null;
    if (!force && this.manifest && !this.usingFallback) {
      return this.manifest;
    }
    const result = await this._requestManifest({
      timeoutMs: source === 'LOCAL' ? 4000 : 10000,
      allowFallback,
      forceReplace: force,
    });
    if (result.stale) return null;
    if (!result.ok) throw new Error(result.error);
    return result.manifest;
  }

  async _requestManifest({ timeoutMs, allowFallback = false, forceReplace = false }) {
    const source = this.dataSource;
    const request = ++this._manifestRequest;
    const isCurrent = () => request === this._manifestRequest;
    const stale = { ok: false, updated: false, stale: true };
    const base = this.getDataBaseUrl(source);
    try {
      // The published reader owns the existing Public fallback. Keep its cache
      // separate so it cannot populate the selected source after a switch.
      const reader = source === 'PUBLIC' ? this._publicReader() : null;
      if (reader) {
        reader._fetchJson = async url => parseManifest(await this._fetchJson(url, { timeoutMs }), source);
      }
      const manifest = reader
        ? await reader.loadManifest({ force: true, allowFallback })
        : parseManifest(await this._fetchJson(`${base}/manifest.json`, { timeoutMs }), source);
      if (!isCurrent()) return stale;
      const signature = this._manifestSignature(manifest);
      const usingFallback = Boolean(reader?.usingFallback);
      this.lastLocalError = null;
      if (!forceReplace && !usingFallback && this.manifest && !this.usingFallback && signature === this.lastManifestSig) {
        return { ok: true, updated: false, manifest: this.manifest };
      }
      this._invalidateProjections();
      this.manifest = manifest;
      this.usingFallback = usingFallback;
      this.lastManifestSig = signature;
      if (usingFallback) {
        for (const run of reader.getCachedRuns()) this._putCache(run.runId, run);
      }
      return { ok: true, updated: true, manifest };
    } catch (err) {
      if (!isCurrent()) return stale;
      const msg = err?.name === 'AbortError' ? 'Timed out' : (err?.message || String(err));
      if (source === 'LOCAL') this.lastLocalError = msg;
      return { ok: false, updated: false, error: msg };
    }
  }

  async setDataSource(source, { force = false } = {}) {
    const next = source === 'LOCAL' ? 'LOCAL' : 'PUBLIC';
    const changed = next !== this.dataSource;
    if (!changed && !force && this.manifest && !this.lastLocalError) {
      return { ok: true, changed: false, manifest: this.manifest };
    }
    if (changed) {
      this.dataSource = next;
      this.manifest = null;
      this.usingFallback = false;
      this.lastManifestSig = '';
      this.lastLocalError = null;
      this._invalidateProjections();
    }
    const result = await this._requestManifest({ timeoutMs: next === 'LOCAL' ? 4000 : 10000,
      allowFallback: next === 'PUBLIC', forceReplace: force });
    return { ...result, changed: !result.stale && (changed || result.updated) };
  }

  async checkForUpdates() {
    return this._requestManifest({ timeoutMs: 3500 });
  }

  async loadCatalogIndex({ force = false } = {}) {
    if (this.catalogIndex && !force) return this.catalogIndex;
    const revision = this._dataRevision;
    if (!this.isLocalMode()) {
      const reader = this._publicReader({ includeCachedRuns: true });
      const catalog = await reader.loadCatalogIndex({ force });
      if (revision !== this._dataRevision) return null;
      for (const run of reader.getCachedRuns()) this._putCache(run.runId, run);
      this.catalogIndex = catalog;
      return catalog;
    }
    if (!this.manifest) return null;
    const localIds = new Set(this.getRunsMeta().map(run => run.runId));
    if (!localIds.size) {
      this.catalogIndex = { format: 'exo.catalog-index.v1', generatedUtc: this.manifest.generatedUtc, totalTargets: 0, targets: [] };
      return this.catalogIndex;
    }
    try {
      const json = await this._fetchJson(`${this.getDataBaseUrl()}/catalog-index.json`, { timeoutMs: 6000 });
      if (revision !== this._dataRevision || !json || !Array.isArray(json.targets)) return null;
      const targets = json.targets.filter(target => localIds.has(target?.runId));
      this.catalogIndex = { ...json, targets, totalTargets: targets.length };
      return this.catalogIndex;
    } catch (_) {
      return null;
    }
  }

  async loadFleet({ force = false } = {}) {
    if (this.fleet && !force) return this.fleet;
    const revision = this._dataRevision;
    if (!this.isLocalMode()) {
      const fleet = await this._publicReader().loadFleet({ force });
      if (revision !== this._dataRevision) return null;
      this.fleet = fleet;
      return fleet;
    }
    if (!this.manifest) return null;
    const runs = this.getRunsMeta();
    const generatedUtc = this.manifest.generatedUtc;
    if (!runs.length) {
      this.fleet = scopeLocalFleet({ contributors: [] }, [], null, generatedUtc);
      return this.fleet;
    }
    try {
      const [json, catalog] = await Promise.all([
        this._fetchJson(`${this.getDataBaseUrl()}/fleet.json`, { timeoutMs: 4000 }),
        this.loadCatalogIndex(),
      ]);
      if (revision !== this._dataRevision || !json || !Array.isArray(json.contributors)) return null;
      this.fleet = scopeLocalFleet(json, runs, catalog, generatedUtc);
      return this.fleet;
    } catch (_) {
      return null;
    }
  }

  async getRun(runId) {
    if (!runId) return null;
    const local = this.isLocalMode();
    const revision = this._dataRevision;
    const meta = this.getRunsMeta().find((r) => r.runId === runId);
    if (!meta) return null;
    if (this.runCache.has(runId)) {
      const cached = this.runCache.get(runId);
      this.runCache.delete(runId);
      this.runCache.set(runId, cached);
      return cached;
    }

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
        timeoutMs: local ? 8000 : 15000,
      });
      if (revision !== this._dataRevision) return null;
      if (local && raw?.runId !== runId) throw new Error('Invalid local replay run ID');
      const normalized = normalizeRun(raw, meta);
      this._putCache(runId, normalized);
      return normalized;
    } catch (err) {
      if (revision !== this._dataRevision) return null;
      console.error(`[DataStore] Error loading run ${runId}:`, err);
      return null;
    }
  }
}
