// ============================================================================
// Exoplanet.md — Start -> Now Continuous Mission Replay Engine (12-Stage)
// ============================================================================

import { PIPELINE_STAGES } from './constants.js';

export class ReplayEngine {
  constructor(dataStore, callbacks = {}) {
    this.store = dataStore;
    this.onStateChange = callbacks.onStateChange || (() => {});
    this.onFrame = callbacks.onFrame || (() => {});

    this.selectedScope = 'ALL'; // 'ALL' or specific runId
    this.playing = true;
    this.speed = 1;

    this.runOrder = []; // list of runIds active in current scope
    this.runIdx = 0;
    this.targetIdx = 0;
    this.stageIdx = 0;
    this.stageProgress = 0; // 0..1 within current stage

    this.currentRun = null;
    this.currentTarget = null;
    this.visitedTargets = new Map(); // ticId -> { raDeg, decDeg, status, ticId, label }

    this._rafId = null;
    this._lastTs = 0;
    this._loadingRun = false;
    this._loadId = 0;
  }

  reset() {
    ++this._loadId;
    this._loadingRun = false;
    this.selectedScope = 'ALL';
    this.playing = false;
    this.runOrder = [];
    this.runIdx = 0;
    this.targetIdx = 0;
    this.stageIdx = 0;
    this.stageProgress = 0;
    this.currentRun = null;
    this.currentTarget = null;
    this.visitedTargets.clear();
  }

  async init(scope = 'ALL') {
    ++this._loadId;
    this._loadingRun = false;
    this.currentRun = null;
    this.currentTarget = null;
    this.selectedScope = scope;
    const metas = this.store.getRunsMeta();
    if (scope === 'ALL') {
      this.runOrder = metas.map((m) => m.runId);
    } else {
      this.runOrder = metas.some((m) => m.runId === scope) ? [scope] : metas.map((m) => m.runId).slice(0, 1);
    }

    this.runIdx = 0;
    this.targetIdx = 0;
    this.stageIdx = 0;
    this.stageProgress = 0;

    if (this.runOrder.length > 0 && !await this._loadCurrentRun()) return false;
    this._notify('init');
    return true;
  }

  async _loadCurrentRun() {
    const runId = this.runOrder[this.runIdx];
    if (!runId) return true;
    const loadId = ++this._loadId;
    this._loadingRun = true;
    try {
      const run = await this.store.getRun(runId);
      if (loadId !== this._loadId) return false;
      this.currentRun = run;
      const targets = run?.targets || [];
      if (this.targetIdx >= targets.length) this.targetIdx = Math.max(0, targets.length - 1);
      this.currentTarget = targets[this.targetIdx] || null;
      this._recordVisited(this.currentTarget);
      return true;
    } finally {
      if (loadId === this._loadId) this._loadingRun = false;
    }
  }

  _recordVisited(target) {
    if (!target) return;
    const ra = Number(target.star?.raDeg);
    const dec = Number(target.star?.decDeg);
    if (Number.isFinite(ra) && Number.isFinite(dec)) {
      this.visitedTargets.set(target.ticId, {
        runId: this.currentRun?.runId || '',
        ticId: target.ticId,
        label: target.label,
        raDeg: ra,
        decDeg: dec,
        distPc: Number.isFinite(Number(target.star?.distPc)) ? Number(target.star.distPc) : null,
        status: target.status,
      });
    }
  }

  startLoop() {
    if (this._rafId) return;
    this._lastTs = performance.now();
    const tick = (now) => {
      const dt = Math.min(100, Math.max(0, now - this._lastTs));
      this._lastTs = now;

      if (this.playing && !this._loadingRun && this.currentTarget) {
        const stage = PIPELINE_STAGES[this.stageIdx] || PIPELINE_STAGES[0];
        const step = (dt * this.speed) / stage.durationMs;
        this.stageProgress += step;
        if (this.stageProgress >= 1) {
          this.stageProgress = 0;
          this._advanceStage(1);
        }
      }

      this.onFrame(this.getSnapshot(), dt);
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  setPlaying(val) {
    this.playing = Boolean(val);
    this._notify('playstate');
  }

  togglePlay() {
    this.setPlaying(!this.playing);
  }

  setSpeed(spd) {
    const n = Number(spd);
    if (Number.isFinite(n) && n > 0) {
      this.speed = n;
      this._notify('speed');
    }
  }

  async setScope(scope) {
    return this.init(scope);
  }

  async restart() {
    this.runIdx = 0;
    this.targetIdx = 0;
    this.stageIdx = 0;
    this.stageProgress = 0;
    if (!await this._loadCurrentRun()) return;
    this._notify('restart');
  }

  async jumpToStage(stageIdx) {
    this.stageIdx = Math.max(0, Math.min(PIPELINE_STAGES.length - 1, stageIdx));
    this.stageProgress = this.stageIdx === PIPELINE_STAGES.length - 1 ? 1 : 0.01;
    this._notify('stage');
  }

  async jumpToTarget(runId, ticIdOrIdx, stageIdx = PIPELINE_STAGES.length - 1, pauseAfter = true) {
    if (runId && !this.store.getRunsMeta().some(meta => meta.runId === runId)) return;
    if (pauseAfter) this.playing = false;

    if (runId && runId !== this.currentRun?.runId) {
      const idxInOrder = this.runOrder.indexOf(runId);
      if (idxInOrder >= 0) {
        this.runIdx = idxInOrder;
      } else {
        this.selectedScope = runId;
        this.runOrder = [runId];
        this.runIdx = 0;
      }
      if (!await this._loadCurrentRun()) return;
    }

    const targets = this.currentRun?.targets || [];
    if (typeof ticIdOrIdx === 'number') {
      this.targetIdx = Math.max(0, Math.min(targets.length - 1, ticIdOrIdx));
    } else {
      const found = targets.findIndex((t) => String(t.ticId) === String(ticIdOrIdx));
      if (found >= 0) this.targetIdx = found;
    }

    this.currentTarget = targets[this.targetIdx] || null;
    this._recordVisited(this.currentTarget);
    this.stageIdx = Math.max(0, Math.min(PIPELINE_STAGES.length - 1, stageIdx));
    this.stageProgress = this.stageIdx === PIPELINE_STAGES.length - 1 ? 1 : 0.25;
    this._notify('jump');
  }

  async jumpToFraction(frac) {
    const f = Math.max(0, Math.min(1, frac));
    const metas = this.store.getRunsMeta();
    const activeMetas = this.selectedScope === 'ALL'
      ? metas
      : metas.filter((m) => m.runId === this.selectedScope);

    const totalTargets = activeMetas.reduce((acc, m) => acc + Math.max(1, m.targetCount || 1), 0);
    if (totalTargets <= 0) return;

    let desired = Math.min(totalTargets - 1, Math.floor(f * totalTargets));
    for (let i = 0; i < activeMetas.length; i++) {
      const cnt = Math.max(1, activeMetas[i].targetCount || 1);
      if (desired < cnt) {
        this.runIdx = i;
        if (!await this._loadCurrentRun()) return;
        const tLen = this.currentRun?.targets?.length || 1;
        this.targetIdx = Math.min(tLen - 1, desired);
        this.currentTarget = this.currentRun?.targets?.[this.targetIdx] || null;
        this._recordVisited(this.currentTarget);
        this.stageIdx = PIPELINE_STAGES.length - 1;
        this.stageProgress = 1;
        this.playing = false;
        this._notify('scrub');
        return;
      }
      desired -= cnt;
    }
  }

  stepForward() {
    this.playing = false;
    this.stageProgress = 0;
    this._advanceStage(1);
  }

  stepBackward() {
    this.playing = false;
    this.stageProgress = 0;
    this._advanceStage(-1);
  }

  async _advanceStage(delta) {
    if (!this.currentRun) return;
    const nextStage = this.stageIdx + delta;
    if (nextStage >= 0 && nextStage < PIPELINE_STAGES.length) {
      this.stageIdx = nextStage;
      this._notify('stage');
      return;
    }

    const targets = this.currentRun.targets || [];
    if (delta > 0) {
      // Next target in current run
      if (this.targetIdx + 1 < targets.length) {
        this.targetIdx += 1;
        this.stageIdx = 0;
        this.currentTarget = targets[this.targetIdx];
        this._recordVisited(this.currentTarget);
        this._notify('target');
        return;
      }
      // Next run in scope
      if (this.runIdx + 1 < this.runOrder.length) {
        this.runIdx += 1;
        this.targetIdx = 0;
        this.stageIdx = 0;
        if (!await this._loadCurrentRun()) return;
        this._notify('run');
        return;
      }
      // End of mission — pause cleanly on REPORT stage
      this.stageIdx = PIPELINE_STAGES.length - 1;
      this.stageProgress = 1;
      this.playing = false;
      this._notify('complete');
    } else {
      // Previous target in current run
      if (this.targetIdx - 1 >= 0) {
        this.targetIdx -= 1;
        this.stageIdx = PIPELINE_STAGES.length - 1;
        this.currentTarget = targets[this.targetIdx];
        this._recordVisited(this.currentTarget);
        this._notify('target');
        return;
      }
      // Previous run in scope
      if (this.runIdx - 1 >= 0) {
        this.runIdx -= 1;
        if (!await this._loadCurrentRun()) return;
        const prevTargets = this.currentRun?.targets || [];
        this.targetIdx = Math.max(0, prevTargets.length - 1);
        this.currentTarget = prevTargets[this.targetIdx] || null;
        this.stageIdx = PIPELINE_STAGES.length - 1;
        this._recordVisited(this.currentTarget);
        this._notify('run');
        return;
      }
      this.stageIdx = 0;
      this.stageProgress = 0;
      this._notify('start');
    }
  }

  getMissionCounts() {
    const metas = this.store.getRunsMeta();
    const activeMetas = this.selectedScope === 'ALL'
      ? metas
      : metas.filter((m) => m.runId === this.selectedScope);

    let totalTargets = 0;
    let currentGlobalIdx = 0;
    for (let i = 0; i < activeMetas.length; i++) {
      const cnt = Math.max(1, activeMetas[i].targetCount || 1);
      if (i < this.runIdx) currentGlobalIdx += cnt;
      totalTargets += cnt;
    }
    currentGlobalIdx += this.targetIdx;

    return {
      currentTargetNumber: Math.min(totalTargets, currentGlobalIdx + 1),
      totalTargets: Math.max(1, totalTargets),
      fraction: totalTargets > 0 ? (currentGlobalIdx + (this.stageIdx + this.stageProgress) / PIPELINE_STAGES.length) / totalTargets : 0,
    };
  }

  getSnapshot() {
    return {
      mode: 'REPLAY',
      playing: this.playing,
      speed: this.speed,
      selectedScope: this.selectedScope,
      runIdx: this.runIdx,
      runCount: this.runOrder.length,
      targetIdx: this.targetIdx,
      stageIdx: this.stageIdx,
      stage: PIPELINE_STAGES[this.stageIdx] || PIPELINE_STAGES[0],
      stageProgress: this.stageProgress,
      run: this.currentRun,
      target: this.currentTarget,
      visited: Array.from(this.visitedTargets.values()),
      counts: this.getMissionCounts(),
    };
  }

  _notify(reason) {
    this.onStateChange(this.getSnapshot(), reason);
  }
}
