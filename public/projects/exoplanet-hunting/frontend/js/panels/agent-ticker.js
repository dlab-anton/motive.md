// ============================================================================
// Exoplanet.md — Panel G: Live Agent Ticker, Cohort Ledger & Edge-Case Badges
// ============================================================================

import { computeStarTelemetry } from '../astro-calc.js';
import { computePlanetHabitability } from '../hz-dossier.js';
import {
  PIPELINE_STAGES,
  edgeFlagSeverity,
  escapeHtml,
  fmtNum,
  fmtPpm,
  getBestPass,
  inferSpectralClass,
  safeNum,
  shortStatus,
  statusCssClass,
} from '../constants.js';

export class AgentTickerPanel {
  constructor(dataStore, onSelectTarget) {
    this.store = dataStore;
    this.onSelectTarget = onSelectTarget || (() => {});

    this.stepperEl = document.getElementById('motive-stepper');
    this.leaseTimerEl = document.getElementById('lease-timer');
    this.presenceEl = document.getElementById('motive-presence-pill');
    this.atbEl = document.getElementById('agent-target-brief');
    this.atbNameEl = document.getElementById('atb-name');
    this.atbMetaEl = document.getElementById('atb-meta');
    this.atbSignalEl = document.getElementById('atb-signal');
    this.atbDossierBtn = document.getElementById('btn-atb-dossier');
    this.edgeFlagsEl = document.getElementById('edge-flags-strip');
    this.ledgerCountEl = document.getElementById('ledger-count');
    this.ledgerBodyEl = document.getElementById('cohort-ledger-body');
    this.btnLedgerRun = document.getElementById('btn-ledger-run');
    this.btnLedgerAll = document.getElementById('btn-ledger-all');
    this.tickerLogEl = document.getElementById('ticker-log');
    this.tickerMetaEl = document.getElementById('ticker-run-meta');

    this.ledgerScope = 'RUN'; // 'RUN' | 'ALL'
    this._leaseRemainingSec = 900;
    this._lastLedgerKey = '';
    this._lastTickerKey = '';
    this._lastFlagsKey = '';
    this._lastBriefKey = '';

    this._bindEvents();
  }

  _bindEvents() {
    if (this.btnLedgerRun) {
      this.btnLedgerRun.addEventListener('click', () => {
        this.ledgerScope = 'RUN';
        this.btnLedgerRun.classList.add('active');
        this.btnLedgerAll?.classList.remove('active');
        this._lastLedgerKey = '';
      });
    }
    if (this.btnLedgerAll) {
      this.btnLedgerAll.addEventListener('click', async () => {
        this.ledgerScope = 'ALL';
        this.btnLedgerAll.classList.add('active');
        this.btnLedgerRun?.classList.remove('active');
        await this.store.preloadAllSummaries(12);
        this._lastLedgerKey = '';
      });
    }
  }

  render(snapshot, dtMs = 16) {
    const run = snapshot?.run;
    const target = snapshot?.target;
    const stageIdx = snapshot?.stageIdx ?? 0;
    const stage = PIPELINE_STAGES[stageIdx] || PIPELINE_STAGES[0];

    // 1. Update Propose -> Scan -> Vet -> Report Stepper
    this._renderStepper(stage.stepPhase);

    // 2. Update 15-min Motive Lease Countdown Timer
    this._updateLeaseTimer(snapshot, dtMs);

    // 2.5 Update Docked Target Details Brief (quiet replacement for intrusive replay popups!)
    this._renderTargetBrief(target, stageIdx);

    // 3. Update Edge-Case Flags Bar
    this._renderEdgeFlags(target, stageIdx);

    // 4. Update Interactive Cohort Star-Grid Ledger
    this._renderLedger(run, target);

    // 5. Update Monospace Telemetry & Narrative Stream
    this._renderTickerLog(snapshot, run, target, stageIdx);
  }

  _renderStepper(activeStep) {
    if (!this.stepperEl) return;
    const order = ['PROPOSE', 'SCAN', 'VET', 'REPORT'];
    const curIdx = order.indexOf(activeStep);
    this.stepperEl.querySelectorAll('.step-node').forEach((node) => {
      const idx = order.indexOf(node.dataset.step);
      node.classList.toggle('active', idx === curIdx);
      node.classList.toggle('done', idx >= 0 && idx < curIdx);
    });
  }

  _updateLeaseTimer(snapshot, dtMs) {
    if (!this.leaseTimerEl) return;
    if (snapshot?.leaseExpiresAt) {
      const remMs = Math.max(0, new Date(snapshot.leaseExpiresAt).getTime() - Date.now());
      this._leaseRemainingSec = remMs / 1000;
    } else {
      // Simulate Motive 15m lease with automatic 400s background renewal
      this._leaseRemainingSec -= dtMs / 1000;
      if (this._leaseRemainingSec < 500) this._leaseRemainingSec = 900;
    }
    const mins = Math.floor(this._leaseRemainingSec / 60);
    const secs = Math.floor(this._leaseRemainingSec % 60);
    this.leaseTimerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    this.leaseTimerEl.classList.toggle('warn', this._leaseRemainingSec < 180 && this._leaseRemainingSec >= 60);
    this.leaseTimerEl.classList.toggle('crit', this._leaseRemainingSec < 60);

    if (this.presenceEl) {
      this.presenceEl.textContent = snapshot?.mode === 'LIVE' ? 'LIVE' : (snapshot?.playing ? 'ACTIVE' : 'PAUSED');
    }
  }

  _renderTargetBrief(target, stageIdx) {
    if (!this.atbEl) return;
    const key = `${target?.ticId || ''}|${target?.status || ''}|${stageIdx >= 9 ? 1 : 0}`;
    if (key === this._lastBriefKey) return;
    this._lastBriefKey = key;

    if (!target) {
      if (this.atbNameEl) this.atbNameEl.textContent = 'AWAITING TARGET';
      if (this.atbMetaEl) this.atbMetaEl.textContent = '—';
      if (this.atbSignalEl) this.atbSignalEl.textContent = '—';
      return;
    }

    const astro = computeStarTelemetry(target);
    const hab = computePlanetHabitability(target);
    const pw = hab.primary;
    const st = String(target.status || 'NULL').toUpperCase();
    const lyStr = astro.distLy !== null ? `${astro.distLy.toFixed(1)} LY (${astro.photonYearLabel})` : 'DIST —';

    this.atbEl.className = `agent-target-brief ${hab.anyInHz ? 'tone-hz' : (st === 'CANDIDATE' || st === 'PROMISING') ? 'tone-pass' : st === 'FALSE_POSITIVE' ? 'tone-veto' : st === 'MARGINAL' ? 'tone-warn' : ''}`;
    if (this.atbNameEl) {
      this.atbNameEl.textContent = `${astro.starName} · ${astro.constellation.abbr}`;
    }
    if (this.atbMetaEl) {
      this.atbMetaEl.textContent = `${astro.spectral} · ${astro.teff ? Math.round(astro.teff) + 'K' : '—'} · ${fmtNum(astro.radiusRsun, 2)} R☉ · ${lyStr}`;
    }
    if (this.atbSignalEl) {
      if (stageIdx < 9) {
        this.atbSignalEl.textContent = `SCANNING PHOTOMETRY · 1 R⊕ = ${astro.earthDepthPpm ? Math.round(astro.earthDepthPpm) + ' ppm' : '—'}`;
      } else if (pw) {
        const hzTag = (pw.inConservativeHz || pw.inOptimisticHz) ? ' · ★ HABITABLE ZONE' : '';
        this.atbSignalEl.textContent = `${st} · P=${pw.periodDays.toFixed(2)}d · ${pw.rp ? pw.rp.toFixed(2) + ' R⊕' : fmtPpm(pw.depthPpm) + ' ppm'} · ${pw.teq ? Math.round(pw.teq) + 'K' : '—'}${hzTag}`;
      } else {
        this.atbSignalEl.textContent = `${st} · NO PERIODIC TRANSIT DETECTED`;
      }
    }
    if (this.atbDossierBtn) {
      this.atbDossierBtn.classList.toggle('in-hz-alert', Boolean(hab.anyInHz));
      this.atbDossierBtn.textContent = hab.anyInHz ? '★ HZ STORY ↗' : 'DOSSIER ↗';
    }
  }

  _renderEdgeFlags(target, stageIdx) {
    if (!this.edgeFlagsEl) return;
    const flags = Array.isArray(target?.edgeCaseFlags) ? target.edgeCaseFlags : [];
    const key = `${target?.ticId}|${flags.join(',')}|${stageIdx >= 6 ? 1 : 0}`;
    if (key === this._lastFlagsKey) return;
    this._lastFlagsKey = key;

    if (!flags.length || stageIdx < 5) {
      this.edgeFlagsEl.innerHTML = '<span class="muted">EDGE FLAGS: NONE ACTIVE</span>';
      return;
    }
    this.edgeFlagsEl.innerHTML = flags.map((f) => {
      const sev = edgeFlagSeverity(f);
      return `<span class="edge-flag-pill ${sev}">${escapeHtml(f)}</span>`;
    }).join('');
  }

  _renderLedger(run, activeTarget) {
    if (!this.ledgerBodyEl || !this.ledgerCountEl) return;

    const rows = [];
    if (this.ledgerScope === 'ALL') {
      for (const r of this.store.getCachedRuns()) {
        for (const t of (r.targets || [])) {
          rows.push({ runId: r.runId, runOrder: r.order, target: t });
        }
      }
    } else if (run?.targets) {
      for (const t of run.targets) {
        rows.push({ runId: run.runId, runOrder: run.order, target: t });
      }
    }

    const key = `${this.ledgerScope}|${run?.runId}|${activeTarget?.ticId}|${rows.length}`;
    if (key === this._lastLedgerKey) return;
    this._lastLedgerKey = key;

    this.ledgerCountEl.textContent = `(${rows.length})`;
    if (!rows.length) {
      this.ledgerBodyEl.innerHTML = '<tr><td colspan="7" class="muted">NO TARGETS LOADED</td></tr>';
      return;
    }

    let html = '';
    for (const item of rows) {
      const t = item.target;
      const p = getBestPass(t);
      const isCur = activeTarget && String(t.ticId) === String(activeTarget.ticId) && item.runId === run?.runId;
      const sp = inferSpectralClass(t.star?.teff, t.star?.spectralClass);
      const stCls = statusCssClass(t.status);
      const flagDot = (t.edgeCaseFlags || []).length > 0 ? ' ⚑' : '';

      html += `
        <tr class="${isCur ? 'active-row' : ''}" data-run-id="${escapeHtml(item.runId)}" data-tic="${escapeHtml(t.ticId)}" title="${escapeHtml(t.label)}${t.edgeCaseFlags?.length ? ' · Flags: ' + t.edgeCaseFlags.join(', ') : ''}">
          <td>${escapeHtml(t.ticId)}${flagDot}</td>
          <td class="muted">${escapeHtml(sp)}</td>
          <td>${fmtNum(p?.periodDays, 2)}</td>
          <td>${fmtPpm(p?.depthPpm)}</td>
          <td>${fmtNum(p?.snr, 1)}</td>
          <td>${fmtNum(p?.sde, 1)}</td>
          <td><span class="ledger-status-tag ${stCls}">${escapeHtml(shortStatus(t.status))}</span></td>
        </tr>`;
    }

    this.ledgerBodyEl.innerHTML = html;
    this.ledgerBodyEl.querySelectorAll('tr[data-tic]').forEach((tr) => {
      tr.addEventListener('click', () => {
        this.onSelectTarget(tr.dataset.runId, tr.dataset.tic);
      });
    });

    // Keep active row scrolled into view
    const activeRow = this.ledgerBodyEl.querySelector('tr.active-row');
    if (activeRow) {
      activeRow.scrollIntoView({ block: 'nearest' });
    }
  }

  _renderTickerLog(snapshot, run, target, stageIdx) {
    if (!this.tickerLogEl) return;

    if (this.tickerMetaEl) {
      this.tickerMetaEl.textContent = run ? `${run.runId} · ${run.pipelineVersion}` : '—';
    }

    // Live SSE mode uses actual streaming logs
    if (snapshot?.mode === 'LIVE' && Array.isArray(snapshot.liveLogs)) {
      const key = `LIVE|${snapshot.liveLogs.length}`;
      if (key === this._lastTickerKey) return;
      this._lastTickerKey = key;
      this.tickerLogEl.innerHTML = snapshot.liveLogs.slice(-60).map((l) =>
        `<div class="log-entry">
           <span class="log-ts">${escapeHtml(l.ts)}</span>
           <span class="log-stage ${l.tone ? 'stage-' + l.tone : ''}">${escapeHtml(l.stage)}</span>
           <span class="log-msg">${escapeHtml(l.msg)}</span>
         </div>`
      ).join('');
      this.tickerLogEl.scrollTop = this.tickerLogEl.scrollHeight;
      return;
    }

    const key = `${run?.runId}|${target?.ticId}|${stageIdx}`;
    if (key === this._lastTickerKey) return;
    this._lastTickerKey = key;

    if (!target) {
      this.tickerLogEl.innerHTML = '<div class="muted">Awaiting telemetry target…</div>';
      return;
    }

    const p = getBestPass(target);
    const sec0 = (target.sectors || [])[0];
    const entries = [];
    const baseTime = (run?.utc || '2026-01-01T00:00:00Z').slice(11, 16);

    const stageLogs = [
      { idx: 0, tag: 'QUEUE', msg: `${run?.taskKind || 'DISCOVERY'} · Selected ${target.label} (${run?.title || run?.runId})` },
      { idx: 1, tag: 'SESSION', msg: `Worker locked · Pipeline ${run?.pipelineVersion || 'v3'} · SHA ${(run?.codeSha256 || 'verified').slice(0, 10)}` },
      { idx: 2, tag: 'PROTO', msg: `Immutable scan protocol locked (exoplanet.evidence.v1 · PHOTOMETRY ONLY)` },
      { idx: 3, tag: 'MAST_DL', msg: `Fetched ${(target.sectors || []).length} single-sector SPOC FITS (${(target.sectors || []).map((s) => 'S' + s.sector).join(', ') || 'none'})` },
      { idx: 4, tag: 'FITS', msg: sec0 ? `S${sec0.sector} CAM ${sec0.camera ?? '?'} CCD ${sec0.ccd ?? '?'} · CROWDSAP ${fmtNum(sec0.crowdsap ?? target.star?.crowdsap, 3)} · SHA ${(sec0.sha256 || '—').slice(0, 10)}` : 'Header verification complete', tone: 'pass' },
      { idx: 5, tag: 'QUALITY', msg: sec0?.funnel ? `Q=0 kept ${sec0.funnel.qualityZero}/${sec0.funnel.raw} cadences` : '16-bit TESS QUALITY flags masked' },
      { idx: 6, tag: 'TRIM', msg: `0.35d orbit-gap edges & >4.5σ flares clipped${(target.sectors || []).some((s) => safeNum(s.exposureDays, 0) > 35) ? ' (2× extended sector detected)' : ''}` },
      { idx: 7, tag: 'DETREND', msg: `Rolling-median detrending wipe complete (PDCSAP + SAP + MOM_CENTR)` },
      { idx: 8, tag: 'ROT_PW', msg: target.rotationSpectrum?.triggered ? `Fast rotator P_rot=${fmtNum(target.rotationSpectrum.peakPeriod, 3)}d (power ${fmtNum(target.rotationSpectrum.peakPower, 2)}) — 3-harmonic pre-whitening ACTIVE` : `Lomb-Scargle 0.15–2.5d quiet (max power ${fmtNum(target.rotationSpectrum?.peakPower, 2)})`, tone: target.rotationSpectrum?.triggered ? 'warn' : '' },
      { idx: 9, tag: 'BLS', msg: p ? `Pass ${p.pass}: P=${fmtNum(p.periodDays, 5)}d · dep=${fmtPpm(p.depthPpm)} ppm · SNR=${fmtNum(p.snr, 2)} · SDE=${fmtNum(p.sde, 2)} (${(target.passes || []).length} pass${(target.passes || []).length === 1 ? '' : 'es'})` : 'No periodic transit peak above threshold' },
      { idx: 10, tag: 'VET_8G', msg: p ? `OE:${p.vetting?.oddEven?.status ?? '—'} · SEC:${p.vetting?.secondary?.status ?? '—'} · FLAT:${p.vetting?.flatness?.status ?? '—'} · SAP:${p.vetting?.sap?.status ?? '—'} · CEN:${p.vetting?.centroid?.status ?? '—'}` : 'Vetting matrix complete', tone: target.status === 'FALSE_POSITIVE' ? 'fail' : target.status === 'PROMISING' || target.status === 'CANDIDATE' ? 'pass' : 'warn' },
      { idx: 11, tag: 'VERDICT', msg: `${target.label} → ${target.status} [${target.classification}] (PHOTOMETRY ONLY · UNCONFIRMED)`, tone: target.status === 'PROMISING' || target.status === 'CANDIDATE' ? 'pass' : target.status === 'FALSE_POSITIVE' ? 'fail' : 'warn' },
    ];

    for (const sl of stageLogs) {
      if (sl.idx <= stageIdx) {
        entries.push({ ts: `${baseTime}:${String(sl.idx * 5).padStart(2, '0')}`, stage: sl.tag, msg: sl.msg, tone: sl.tone || '' });
      }
    }

    // Append authentic target narrative items at VET / REPORT stage
    if (stageIdx >= 10 && Array.isArray(target.narrative)) {
      target.narrative.forEach((line, i) => {
        entries.push({ ts: `NOTE ${i + 1}`, stage: 'AGENT', msg: line, tone: '' });
      });
    }

    this.tickerLogEl.innerHTML = entries.map((e) =>
      `<div class="log-entry">
         <span class="log-ts">${escapeHtml(e.ts)}</span>
         <span class="log-stage ${e.tone ? 'stage-' + e.tone : ''}">${escapeHtml(e.stage)}</span>
         <span class="log-msg">${escapeHtml(e.msg)}</span>
       </div>`
    ).join('');
    this.tickerLogEl.scrollTop = this.tickerLogEl.scrollHeight;
  }
}
