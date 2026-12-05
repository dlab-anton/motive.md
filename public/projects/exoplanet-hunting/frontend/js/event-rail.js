// ============================================================================
// Exoplanet.md — Stellaris / Civ-Style Persistent Mission Event Alert Stack
// Stacks high-signal discoveries & anomalies along the side of the console:
//   - Hover any alert emblem -> rich slide-out preview card
//   - Click any alert emblem -> opens full World/HZ/Event Dossier for that star
//   - Right-click (or ✕)     -> dismisses individual alert cleanly
// ============================================================================

import { computeStarTelemetry } from './astro-calc.js';
import { computePlanetHabitability } from './hz-dossier.js';
import { escapeHtml, fmtNum, fmtPpm, getBestPass, safeNum } from './constants.js';

const MAX_STACK_ALERTS = 7;

export class MissionEventRail {
  constructor(callbacks = {}) {
    this.onOpenDossier = callbacks.onOpenDossier || (() => {});
    this.onJumpToTarget = callbacks.onJumpToTarget || (() => {});

    this.railEl = document.getElementById('mission-event-rail');
    this.listEl = document.getElementById('event-rail-list');
    this.toggleBtn = document.getElementById('btn-toggle-event-rail');
    this.chevronEl = document.getElementById('event-rail-chevron');
    this.clearBtn = document.getElementById('btn-clear-event-rail');
    this.countBadge = document.getElementById('event-rail-count');

    this.alerts = []; // newest first
    this._seenKeys = new Set();
    this.expanded = false;
    this._pulseTimer = null;

    this._bindEvents();
  }

  _bindEvents() {
    this.clearBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.clearAll();
    });
    this.toggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setExpanded(!this.expanded);
    });
    document.addEventListener('pointerdown', (e) => {
      if (this.expanded && this.railEl && !this.railEl.contains(e.target)) {
        this.setExpanded(false);
      }
    });
  }

  setExpanded(open) {
    this.expanded = Boolean(open) && this.alerts.length > 0;
    this.railEl?.classList.toggle('expanded', this.expanded);
    if (this.toggleBtn) this.toggleBtn.setAttribute('aria-expanded', this.expanded ? 'true' : 'false');
    if (this.chevronEl) this.chevronEl.textContent = this.expanded ? '▾' : '▴';
  }

  clearAll() {
    this.alerts = [];
    this._seenKeys.clear();
    this.setExpanded(false);
    this._render();
  }

  dismiss(alertId) {
    this.alerts = this.alerts.filter((a) => a.id !== alertId);
    if (this.alerts.length === 0) this.setExpanded(false);
    this._render();
  }

  recordAcquire(run, target) {
    if (!target) return;
    const astro = computeStarTelemetry(target);
    const hab = computePlanetHabitability(target);

    // Keep the side stack signal-rich: only surface real Habitable Zone hits on acquire (routine star switches live in Panel G Target Brief!)
    if (hab.anyInHz) {
      const hzWorld = hab.allWorlds.find((w) => w.inConservativeHz || w.inOptimisticHz);
      if (hzWorld && ['CANDIDATE', 'PROMISING', 'MARGINAL'].includes(hzWorld.status)) {
        this._pushAlert({
          id: `hz_${target.ticId}_p${hzWorld.passNum}`,
          dedupeKey: `HZ|${target.ticId}|${hzWorld.passNum}`,
          kind: 'HABITABLE_ZONE',
          tone: 'green',
          glyph: '★',
          shortTag: 'HZ HIT',
          eyebrow: 'HABITABLE ZONE WORLD DETECTED',
          title: `${astro.starName} · P${hzWorld.passNum}`,
          summary: `${hzWorld.rp ? hzWorld.rp.toFixed(2) + ' R⊕' : 'Signal'} at P=${hzWorld.periodDays.toFixed(2)}d receives ${fmtNum(hzWorld.seff, 2)}× Earth sunlight (T_eq ≈ ${Math.round(hzWorld.teq)} K) — inside the ${hzWorld.zoneLabel.toLowerCase()}!`,
          specs: [
            { k: 'INSOLATION', v: `${fmtNum(hzWorld.seff, 2)}× Earth` },
            { k: 'EST. TEMP', v: `${Math.round(hzWorld.teq)} K (${Math.round(hzWorld.teq - 273)}°C)` },
          ],
          runId: run?.runId || '',
          target,
          passIdx: hzWorld.idx,
          priority: 10,
        });
      }
    }
  }

  recordVerdict(run, target) {
    if (!target) return;
    const st = String(target.status || 'NULL').toUpperCase();
    const pass = getBestPass(target);
    const vet = pass?.vetting || {};
    const hab = computePlanetHabitability(target);
    const pw = hab.primary;
    const astro = hab.astro;

    const secSig = Math.abs(safeNum(vet.secondary?.sigma, 0) || 0);
    const flatSig = Math.abs(safeNum(vet.flatness?.sigma, 0) || 0);
    const durRatio = safeNum(vet.physical?.durRatio, null);
    const highSigmaLeak = (String(vet.secondary?.status || '').toLowerCase() === 'pass' && secSig >= 5.0)
      || (String(vet.flatness?.status || '').toLowerCase() === 'pass' && flatSig >= 5.0)
      || (durRatio !== null && durRatio > 1.5);

    // 1. Habitable Zone Hit (highest priority!)
    const hzWorld = hab.allWorlds.find((w) => (w.inConservativeHz || w.inOptimisticHz) && ['CANDIDATE', 'PROMISING', 'MARGINAL'].includes(w.status));
    if (hzWorld) {
      this._pushAlert({
        id: `hz_${target.ticId}_p${hzWorld.passNum}`,
        dedupeKey: `HZ|${target.ticId}|${hzWorld.passNum}`,
        kind: 'HABITABLE_ZONE',
        tone: 'green',
        glyph: '★',
        shortTag: 'HZ HIT',
        eyebrow: 'HABITABLE ZONE SIGNAL (UNCONFIRMED)',
        title: `${astro.starName} · P${hzWorld.passNum}`,
        summary: `Candidate receives ${fmtNum(hzWorld.seff, 2)}× Earth sunlight (T_eq ${Math.round(hzWorld.teq)} K) in ${astro.constellation.name}. Click to inspect full Earth comparison & surface sky view.`,
        specs: [
          { k: 'RADIUS / P', v: `${hzWorld.rp ? hzWorld.rp.toFixed(2) + ' R⊕' : '—'} · ${hzWorld.periodDays.toFixed(2)}d` },
          { k: 'ZONE', v: hzWorld.inConservativeHz ? 'CONSERVATIVE HZ' : 'OPTIMISTIC HZ' },
        ],
        runId: run?.runId || '',
        target,
        passIdx: hzWorld.idx,
        priority: 10,
      });
    }

    // 2. Multi-planet system recovery
    const goodPasses = hab.allWorlds.filter((w) => ['CANDIDATE', 'PROMISING'].includes(w.status));
    if (goodPasses.length >= 2) {
      this._pushAlert({
        id: `multi_${target.ticId}`,
        dedupeKey: `MULTI|${target.ticId}`,
        kind: 'MULTI_PLANET',
        tone: 'green',
        glyph: '◈',
        shortTag: `${goodPasses.length} PL`,
        eyebrow: `MULTI-PLANET SYSTEM (${goodPasses.length} WORLDS)`,
        title: astro.starName,
        summary: `Iterative BLS recovered ${goodPasses.length} distinct periodic transit signals (${goodPasses.map((w) => w.periodDays.toFixed(2) + 'd').join(', ')}) passing 8-gate screening.`,
        specs: [
          { k: 'WORLDS', v: `${goodPasses.length} Transiting Signals` },
          { k: 'DISTANCE', v: astro.distLy ? `${astro.distLy.toFixed(1)} LY` : '—' },
        ],
        runId: run?.runId || '',
        target,
        passIdx: 0,
        priority: 9,
      });
    } else if ((st === 'CANDIDATE' || st === 'PROMISING') && !highSigmaLeak && pw) {
      const isEarthSized = pw.rp !== null && pw.rp <= 1.65;
      this._pushAlert({
        id: `cand_${target.ticId}`,
        dedupeKey: `CAND|${target.ticId}`,
        kind: isEarthSized ? 'EARTH_SIZED' : 'CANDIDATE',
        tone: 'green',
        glyph: isEarthSized ? '◎' : '◈',
        shortTag: pw.rp ? `${pw.rp.toFixed(1)}R⊕` : 'LOCK',
        eyebrow: isEarthSized ? 'EARTH-SIZED SIGNAL LOCKED' : `TRANSIT SIGNAL · ${st}`,
        title: astro.starName,
        summary: `Clean ${pw.rp ? pw.rp.toFixed(2) + ' R⊕ ' : ''}signal at P=${pw.periodDays.toFixed(3)}d (${fmtPpm(pw.depthPpm)} ppm, SNR ${fmtNum(pw.snr, 1)}) passed all 8 screening gates. Photometry only — requires holdout & RV.`,
        specs: [
          { k: 'SIZE / DEPTH', v: `${pw.rp ? pw.rp.toFixed(2) + ' R⊕' : '—'} · ${fmtPpm(pw.depthPpm)} ppm` },
          { k: 'T_EQ / S_EFF', v: pw.teq ? `${Math.round(pw.teq)} K · ${fmtNum(pw.seff, 1)}× S⊕` : '—' },
        ],
        runId: run?.runId || '',
        target,
        passIdx: pw.idx,
        priority: 8,
      });
    } else if (highSigmaLeak) {
      this._pushAlert({
        id: `leak_${target.ticId}`,
        dedupeKey: `LEAK|${target.ticId}`,
        kind: 'HIGH_SIGMA_LEAK',
        tone: 'amber',
        glyph: '△',
        shortTag: 'LEAK',
        eyebrow: 'HIGH-σ VETO LEAK DETECTED',
        title: astro.starName,
        summary: `Automated screening flagged SEC ${fmtNum(vet.secondary?.sigma, 1)}σ / FLAT ${fmtNum(vet.flatness?.sigma, 1)}σ / T14 ${fmtNum(durRatio, 2)}× — likely spotted rotator or binary alias.`,
        specs: [
          { k: 'SEC / FLAT', v: `${fmtNum(vet.secondary?.sigma, 1)}σ / ${fmtNum(vet.flatness?.sigma, 1)}σ` },
          { k: 'T14 RATIO', v: `${fmtNum(durRatio, 2)}× max` },
        ],
        runId: run?.runId || '',
        target,
        passIdx: pw?.idx ?? 0,
        priority: 6,
      });
    } else if (st === 'INCONCLUSIVE' && target.deepVet?.holdout?.status === 'fail') {
      const ho = target.deepVet.holdout;
      this._pushAlert({
        id: `ho_${target.ticId}`,
        dedupeKey: `HOLDOUT|${target.ticId}`,
        kind: 'HOLDOUT_FAIL',
        tone: 'amber',
        glyph: '◫',
        shortTag: 'HO FAIL',
        eyebrow: 'FIT-BLIND HOLDOUT FALSIFIED',
        title: astro.starName,
        summary: `Locked training ephemeris did not reproduce in blind Sector ${ho.sector ?? '?'} (SNR ${fmtNum(ho.snr, 2)}σ). Real TPF + holdout prevented a false discovery!`,
        specs: [
          { k: 'HOLDOUT', v: `S${ho.sector ?? '?'} · ${fmtNum(ho.snr, 2)}σ` },
          { k: 'DISPOSITION', v: 'HONEST INCONCLUSIVE' },
        ],
        runId: run?.runId || '',
        target,
        passIdx: pw?.idx ?? 0,
        priority: 7,
      });
    } else if (st === 'FALSE_POSITIVE' && String(vet.oddEven?.status || '').toLowerCase() === 'fail') {
      this._pushAlert({
        id: `eb_${target.ticId}`,
        dedupeKey: `EB|${target.ticId}`,
        kind: 'BINARY_VETO',
        tone: 'red',
        glyph: '⚡',
        shortTag: 'EB FP',
        eyebrow: 'ECLIPSING BINARY AUTO-VETO',
        title: astro.starName,
        summary: `Odd vs Even transit depth differed by ${fmtNum(vet.oddEven?.sigma, 2)}σ — unmistakable signature of two stars eclipsing each other rather than a planet.`,
        specs: [
          { k: 'ODD/EVEN', v: `${fmtNum(vet.oddEven?.sigma, 2)}σ MISMATCH` },
          { k: 'PERIOD', v: pass?.periodDays ? `${fmtNum(pass.periodDays, 3)}d` : '—' },
        ],
        runId: run?.runId || '',
        target,
        passIdx: pw?.idx ?? 0,
        priority: 5,
      });
    } else if (target.deepVet?.tpf) {
      this._pushAlert({
        id: `tpf_${target.ticId}`,
        dedupeKey: `TPF|${target.ticId}`,
        kind: 'TPF_DEEP_VET',
        tone: 'cyan',
        glyph: '◉',
        shortTag: 'TPF 11×11',
        eyebrow: '11×11 PIXEL TPF DEEP-VET',
        title: astro.starName,
        summary: `Real NASA TESS Target Pixel File OOT−IN difference heatmap loaded to check whether flux drop sits on target or a background Gaia neighbor.`,
        specs: [
          { k: 'TPF STATUS', v: String(target.deepVet.tpf.status || 'LOADED').toUpperCase() },
          { k: 'SHIFT', v: target.deepVet.tpf.shiftPx ? `${(target.deepVet.tpf.shiftPx * 1000).toFixed(1)} mpx` : '—' },
        ],
        runId: run?.runId || '',
        target,
        passIdx: pw?.idx ?? 0,
        priority: 5,
      });
    }
  }

  _shortTag(target) {
    const lbl = String(target?.label || target?.ticId || '');
    const m = lbl.match(/TOI[-\s]?(\d+(?:\.\d+)?)/i);
    if (m) return `TOI-${m[1].slice(0, 4)}`;
    return String(target?.ticId || 'STAR').slice(-4);
  }

  _pushAlert(alert) {
    if (alert.dedupeKey) {
      if (this._seenKeys.has(alert.dedupeKey)) return;
      this._seenKeys.add(alert.dedupeKey);
    }
    this.alerts.unshift(alert);
    if (this.alerts.length > MAX_STACK_ALERTS) {
      // Drop lowest-priority oldest entry
      this.alerts = this.alerts.slice(0, MAX_STACK_ALERTS);
    }
    this._render();
    if (!this.expanded && this.toggleBtn) {
      this.toggleBtn.classList.remove('er-pulse');
      void this.toggleBtn.offsetWidth;
      this.toggleBtn.classList.add('er-pulse');
      clearTimeout(this._pulseTimer);
      this._pulseTimer = setTimeout(() => this.toggleBtn?.classList.remove('er-pulse'), 1200);
    }
  }

  _render() {
    if (!this.listEl) return;
    if (this.railEl) {
      this.railEl.classList.toggle('has-alerts', this.alerts.length > 0);
      if (this.alerts.length === 0) this.railEl.classList.remove('expanded');
    }
    if (this.countBadge) {
      this.countBadge.textContent = `${this.alerts.length}`;
    }
    if (this.clearBtn) {
      this.clearBtn.classList.toggle('hidden', this.alerts.length < 2);
    }

    this.listEl.innerHTML = this.alerts.map((a, idx) => `
      <div class="er-item tone-${escapeHtml(a.tone)} ${idx === 0 ? 'er-enter' : ''}" data-alert-id="${escapeHtml(a.id)}">
        <div class="er-row-main" role="button" tabindex="0" title="Click to open World &amp; HZ Dossier">
          <div class="er-row-top">
            <span class="er-glyph">${escapeHtml(a.glyph)}</span>
            <span class="er-hc-eyebrow">${escapeHtml(a.eyebrow)}</span>
            <span class="er-tag">${escapeHtml(a.shortTag)}</span>
          </div>
          <div class="er-hc-title">${escapeHtml(a.title)}</div>
          <div class="er-hc-summary">${escapeHtml(a.summary)}</div>
        </div>
        <button type="button" class="er-hc-dismiss" data-dismiss-id="${escapeHtml(a.id)}" title="Dismiss alert" aria-label="Dismiss alert">✕</button>
      </div>
    `).join('');

    this.listEl.querySelectorAll('.er-item').forEach((item) => {
      const id = item.dataset.alertId;
      const alertObj = this.alerts.find((a) => a.id === id);
      if (!alertObj) return;

      const openFn = () => {
        this.setExpanded(false);
        this.onOpenDossier({
          target: alertObj.target,
          runId: alertObj.runId,
          passIdx: alertObj.passIdx,
          eventContext: {
            tone: alertObj.tone,
            eyebrow: alertObj.eyebrow,
            summary: alertObj.summary,
            onJump: () => this.onJumpToTarget(alertObj.runId, alertObj.target?.ticId),
          },
        });
      };

      const rowMain = item.querySelector('.er-row-main');
      rowMain?.addEventListener('click', openFn);
      rowMain?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openFn();
        }
      });
      item.querySelector('[data-dismiss-id]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.dismiss(id);
      });
      item.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.dismiss(id);
      });
    });
  }
}
