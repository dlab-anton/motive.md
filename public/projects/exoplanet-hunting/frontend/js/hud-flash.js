// ============================================================================
// Exoplanet.md — NASA Mission-Control Star-Acquisition & Verdict Notification Card
// Features:
//   - Large, crystal-clear structured telemetry card (IBM Plex Sans + JetBrains Mono)
//   - Generous display duration (5.5s acquire / 8.5s candidate & HZ alerts)
//   - Pause-on-hover so it NEVER vanishes while reading + manual ✕ dismiss
//   - Direct [WORLD & HZ STORY ↗] action button when a candidate or HZ hit occurs
// ============================================================================

import { computeStarTelemetry } from './astro-calc.js';
import { computePlanetHabitability } from './hz-dossier.js';
import { escapeHtml, fmtNum, fmtPpm, getBestPass, safeNum } from './constants.js';

export class HudFlashOverlay {
  constructor(sfx, onOpenHzDossier) {
    this.sfx = sfx || null;
    this.onOpenHzDossier = onOpenHzDossier || (() => {});

    this.bannerEl = document.getElementById('hud-flash-banner');
    this.eyebrowEl = document.getElementById('hud-flash-eyebrow');
    this.mainEl = document.getElementById('hud-flash-main');
    this.gridEl = document.getElementById('hud-flash-grid');
    this.subEl = document.getElementById('hud-flash-sub');
    this.actionBtn = document.getElementById('hud-flash-action');
    this.closeBtn = document.getElementById('hud-flash-close');
    this.progressEl = document.getElementById('hud-flash-progress');

    this.panelSky = document.getElementById('panel-sky');
    this.panelStar = document.getElementById('panel-star3d');

    this._panelFlashTimer = null;
    this._activeDuration = 5500;
    this._remainingMs = 0;
    this._lastTickTs = 0;
    this._hovered = false;
    this._rafId = null;

    this._bindEvents();
  }

  _bindEvents() {
    this.closeBtn?.addEventListener('click', () => this.hide());
    this.actionBtn?.addEventListener('click', () => {
      this.hide();
      this.onOpenHzDossier();
    });
    this.bannerEl?.addEventListener('pointerenter', () => {
      this._hovered = true;
    });
    this.bannerEl?.addEventListener('pointerleave', () => {
      this._hovered = false;
      this._lastTickTs = performance.now();
    });
  }

  hide() {
    this._remainingMs = 0;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this.bannerEl?.classList.remove('visible');
  }

  triggerAcquire(target) {
    if (!target || !this.bannerEl) return;
    const astro = computeStarTelemetry(target);
    const hab = computePlanetHabitability(target);
    const lyStr = astro.distLy !== null ? `${astro.distLy.toFixed(1)} LY` : '—';
    const teffStr = astro.teff !== null ? `${Math.round(astro.teff)} K` : '—';
    const ePpm = astro.earthDepthPpm !== null ? `${Math.round(astro.earthDepthPpm)} ppm` : '—';

    const cells = [
      { k: 'CONSTELLATION', v: `${astro.constellation.abbr} · ${astro.constellation.name}` },
      { k: 'DISTANCE / LIGHT', v: `${lyStr} · ${astro.photonYearLabel}` },
      { k: 'HOST STAR', v: `${astro.spectral} · ${teffStr} · ${fmtNum(astro.radiusRsun, 2)} R☉` },
      { k: '1 R⊕ SENSITIVITY', v: `${ePpm} · HZ ${astro.hzPeriodInnerD ? Math.round(astro.hzPeriodInnerD) : '—'}–${astro.hzPeriodOuterD ? Math.round(astro.hzPeriodOuterD) : '—'}d` },
    ];

    const sub = `RA ${astro.raHms} · DEC ${astro.decDms} · Hover card to pause`;
    this._show({
      tone: hab.anyInHz ? 'candidate' : 'acquire',
      eyebrow: hab.anyInHz ? 'HABITABLE ZONE SYSTEM ACQUIRED' : 'NEW STAR SYSTEM ACQUIRED',
      title: astro.starName,
      cells,
      sub,
      showHzAction: Boolean(hab.primary),
      hzActionLabel: hab.anyInHz ? 'EXPLORE HABITABLE ZONE STORY ↗' : 'WORLD & HZ DOSSIER ↗',
      durationMs: hab.anyInHz ? 8000 : 5500,
    });
    this._pulsePanels('panel-flash-acquire');
    this.sfx?.playAcquire();
  }

  triggerVerdict(target) {
    if (!target || !this.bannerEl) return;
    const st = String(target.status || 'NULL').toUpperCase();
    const pass = getBestPass(target);
    const vet = pass?.vetting || {};
    const hab = computePlanetHabitability(target);
    const pw = hab.primary;

    const secSig = Math.abs(safeNum(vet.secondary?.sigma, 0) || 0);
    const flatSig = Math.abs(safeNum(vet.flatness?.sigma, 0) || 0);
    const durRatio = safeNum(vet.physical?.durRatio, null);
    const highSigmaLeak = (String(vet.secondary?.status || '').toLowerCase() === 'pass' && secSig >= 5.0)
      || (String(vet.flatness?.status || '').toLowerCase() === 'pass' && flatSig >= 5.0)
      || (durRatio !== null && durRatio > 1.5);

    if (st === 'CANDIDATE' || st === 'PROMISING') {
      if (highSigmaLeak) {
        this._show({
          tone: 'caution',
          eyebrow: 'HIGH-σ VETO CAUTION',
          title: target.label || `TIC ${target.ticId}`,
          cells: [
            { k: 'SECONDARY', v: `${fmtNum(vet.secondary?.sigma, 1)}σ` },
            { k: 'OOT FLATNESS', v: `${fmtNum(vet.flatness?.sigma, 1)}σ` },
            { k: 'T14 / T14_MAX', v: `${fmtNum(durRatio, 2)}×` },
            { k: 'ACTION', v: 'DEEP VET REQUIRED' },
          ],
          sub: 'Rotator or unphysical transit duration detected — requires holdout & TPF review.',
          showHzAction: Boolean(pw),
          hzActionLabel: 'INSPECT WORLD & HZ DOSSIER ↗',
          durationMs: 7000,
        });
        this._pulsePanels('panel-flash-warn');
        this.sfx?.playCaution();
        return;
      }

      const inHz = Boolean(pw && (pw.inConservativeHz || pw.inOptimisticHz));
      this._show({
        tone: 'candidate',
        eyebrow: inHz ? '★ HABITABLE ZONE SIGNAL LOCKED (UNCONFIRMED)' : `TRANSIT SIGNAL LOCKED · ${st}`,
        title: target.label || `TIC ${target.ticId}`,
        cells: [
          { k: 'PERIOD / DEPTH', v: `P = ${fmtNum(pass?.periodDays, 3)}d · ${fmtPpm(pass?.depthPpm)} ppm` },
          { k: 'EST. SIZE', v: pw?.rp ? `${pw.rp.toFixed(2)} R⊕ · SNR ${fmtNum(pass?.snr, 1)}` : `SNR ${fmtNum(pass?.snr, 1)}` },
          { k: 'INSOLATION / T_EQ', v: pw?.teq ? `${fmtNum(pw.seff, 2)}× S⊕ · ${Math.round(pw.teq)} K` : '—' },
          { k: 'HABITABILITY', v: pw?.zoneLabel || 'SCREENING ONLY' },
        ],
        sub: '8-Gate TESS screening passed · Photometry only (STRUCTURE_ONLY · NOT_VALIDATED).',
        showHzAction: true,
        hzActionLabel: inHz ? '★ OPEN HABITABLE ZONE STORY ↗' : 'OPEN WORLD & HZ STORY ↗',
        durationMs: 8500,
      });
      this._pulsePanels('panel-flash-pass');
      this.sfx?.playCandidate();
    } else if (st === 'FALSE_POSITIVE' || st === 'FALSE-POSITIVE') {
      const reason = this._formatVetoReason(target, pass);
      this._show({
        tone: 'veto',
        eyebrow: 'FALSE POSITIVE VETO TRIGGERED',
        title: target.label || `TIC ${target.ticId}`,
        cells: [
          { k: 'VETO CAUSE', v: reason },
          { k: 'PERIOD / SNR', v: pass?.periodDays ? `${fmtNum(pass.periodDays, 3)}d · SNR ${fmtNum(pass.snr, 1)}` : '—' },
        ],
        sub: 'Automated 8-gate rejection logged cleanly; null & FP trial count preserved.',
        showHzAction: false,
        durationMs: 5200,
      });
      this._pulsePanels('panel-flash-veto');
      this.sfx?.playVeto();
    } else if (st === 'INCONCLUSIVE' && target.deepVet?.holdout?.status === 'fail') {
      const ho = target.deepVet.holdout;
      this._show({
        tone: 'caution',
        eyebrow: 'FIT-BLIND HOLDOUT FAILED',
        title: target.label || `TIC ${target.ticId}`,
        cells: [
          { k: 'HOLDOUT SECTOR', v: `S${ho.sector ?? '?'} · SNR ${fmtNum(ho.snr, 2)}σ` },
          { k: 'DISPOSITION', v: 'HONEST INCONCLUSIVE' },
        ],
        sub: 'Training ephemeris did not reproduce on blind holdout sector.',
        showHzAction: Boolean(pw),
        hzActionLabel: 'WORLD & HZ DOSSIER ↗',
        durationMs: 6500,
      });
      this._pulsePanels('panel-flash-warn');
      this.sfx?.playCaution();
    } else if (st === 'MARGINAL' || target.rotationSpectrum?.triggered) {
      const rotP = safeNum(target.rotationSpectrum?.peakPeriod, null);
      this._show({
        tone: 'caution',
        eyebrow: target.rotationSpectrum?.triggered && rotP ? 'FAST SPOTTED ROTATOR' : 'MARGINAL SIGNAL',
        title: target.label || `TIC ${target.ticId}`,
        cells: [
          { k: 'SIGNAL', v: pass?.periodDays ? `P = ${fmtNum(pass.periodDays, 3)}d · SNR ${fmtNum(pass.snr, 1)}` : `Prot = ${rotP ? rotP.toFixed(3) + 'd' : '—'}` },
          { k: 'NEXT STEP', v: 'DEEP VET & HOLDOUT' },
        ],
        sub: 'Requires multi-sector fit-blind holdout and 11×11 TPF inspection.',
        showHzAction: Boolean(pw),
        hzActionLabel: 'WORLD & HZ DOSSIER ↗',
        durationMs: 5500,
      });
      this._pulsePanels('panel-flash-warn');
      this.sfx?.playCaution();
    }
  }

  _formatVetoReason(target, pass) {
    const vet = pass?.vetting || {};
    if (String(vet.oddEven?.status || '').toLowerCase() === 'fail') {
      return `Odd/Even ${fmtNum(vet.oddEven.sigma, 2)}σ (Eclipsing Binary)`;
    }
    if (String(vet.sap?.status || '').toLowerCase() === 'fail') {
      return `SAP/PDC ${fmtNum(vet.sap.ratio, 2)}× (Systematic Ramp)`;
    }
    if (String(vet.centroid?.status || '').toLowerCase() === 'fail') {
      return `Centroid Shift ${fmtNum((vet.centroid.shiftPx || 0) * 1000, 1)} mpx (Blend)`;
    }
    if (String(vet.flatness?.status || '').toLowerCase() === 'fail') {
      return `OOT Flatness ${fmtNum(vet.flatness.sigma, 1)}σ (V-Shaped / Rotator)`;
    }
    if (String(vet.secondary?.status || '').toLowerCase() === 'fail') {
      return `Secondary Eclipse ${fmtNum(vet.secondary.sigma, 1)}σ`;
    }
    return (target.edgeCaseFlags || [])[0] || 'False Positive Artifact';
  }

  _show({ tone, eyebrow, title, cells = [], sub = '', showHzAction = false, hzActionLabel = 'WORLD & HZ DOSSIER ↗', durationMs = 5500 }) {
    if (!this.bannerEl) return;
    if (this._rafId) cancelAnimationFrame(this._rafId);

    this.bannerEl.className = `hud-flash-banner tone-${tone} visible`;
    if (this.eyebrowEl) this.eyebrowEl.textContent = eyebrow;
    if (this.mainEl) this.mainEl.textContent = title;
    if (this.subEl) this.subEl.textContent = sub;

    if (this.gridEl) {
      this.gridEl.innerHTML = cells.map((c) => `
        <div class="hf-cell">
          <span class="hf-k">${escapeHtml(c.k)}</span>
          <span class="hf-v">${escapeHtml(c.v)}</span>
        </div>
      `).join('');
    }

    if (this.actionBtn) {
      this.actionBtn.classList.toggle('hidden', !showHzAction);
      this.actionBtn.textContent = hzActionLabel;
    }

    this._activeDuration = durationMs;
    this._remainingMs = durationMs;
    this._lastTickTs = performance.now();
    this._tickCountdown();
  }

  _tickCountdown() {
    const step = (now) => {
      const dt = Math.min(100, Math.max(0, now - this._lastTickTs));
      this._lastTickTs = now;
      if (!this._hovered) {
        this._remainingMs -= dt;
      }
      const frac = Math.max(0, Math.min(1, this._remainingMs / Math.max(1, this._activeDuration)));
      if (this.progressEl) {
        this.progressEl.style.width = `${(frac * 100).toFixed(1)}%`;
      }
      if (this._remainingMs <= 0) {
        this.hide();
        return;
      }
      this._rafId = requestAnimationFrame(step);
    };
    this._rafId = requestAnimationFrame(step);
  }

  _pulsePanels(cls) {
    clearTimeout(this._panelFlashTimer);
    const classes = ['panel-flash-acquire', 'panel-flash-pass', 'panel-flash-veto', 'panel-flash-warn'];
    for (const p of [this.panelSky, this.panelStar]) {
      if (!p) continue;
      p.classList.remove(...classes);
      void p.offsetWidth;
      p.classList.add(cls);
    }
    this._panelFlashTimer = setTimeout(() => {
      for (const p of [this.panelSky, this.panelStar]) {
        p?.classList.remove(...classes);
      }
    }, 900);
  }
}
