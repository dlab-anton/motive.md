// ============================================================================
// Exoplanet.md — Interactive World & Habitable Zone Story Dossier Modal
// Renders:
//   1. True-to-Scale World Comparison Canvas (Planet vs Earth / Mars / Neptune + Star vs Sun)
//   2. Dual-Scale Habitable Zone Orbit Comparison (This System vs Our Solar System)
//   3. Surface Climate / Liquid-Water Window / Tidal Locking / Flare Environment / Human Story
//   4. Honest 4-Stage NASA Confirmation Roadmap (Photometry != Confirmation)
// ============================================================================

import { computeStarTelemetry } from './astro-calc.js';
import { COLORS, clamp, copyToClipboard, escapeHtml, fmtNum, getBestPass, safeNum, setupHiDPICanvas, starColorFromTeff } from './constants.js';
import { evaluatePlanetPhysicalModel } from './planet-physics.js';
import { SKY_ATMOS_PRIORS, WebGLSkyViewRenderer } from './webgl-skyview3d.js';

export function computePlanetHabitability(target, selectedPassIdx = null) {
  const star = target?.star || {};
  const astro = computeStarTelemetry(target);
  const pass = getBestPass(target, selectedPassIdx);
  const passes = Array.isArray(target?.passes) ? target.passes : [];
  const teff = safeNum(star.teff, 3600);
  const radiusRsun = clamp(safeNum(star.radiusRsun, 0.45), 0.11, 2.2);
  const mStar = astro.massMsun || clamp(Math.pow(radiusRsun, 1.05), 0.1, 1.5);
  const lum = astro.lumLsun || (Math.pow(radiusRsun, 2) * Math.pow(teff / 5772, 4));

  const enrichPass = (p, idx) => {
    if (!p) return null;
    const phys = p.vetting?.physical || {};
    const periodDays = safeNum(p.periodDays, null);
    const depthPpm = safeNum(p.depthPpm, null);
    let rp = safeNum(phys.rpRearth, null);
    if (rp === null && depthPpm !== null && depthPpm > 0) {
      rp = Math.sqrt(depthPpm * 1e-6) * radiusRsun * 109.076;
    }
    let aAu = null;
    let seff = safeNum(phys.seffEarth, null);
    let teq = safeNum(phys.teqK, null);
    if (periodDays !== null && periodDays > 0) {
      aAu = Math.pow(Math.pow(periodDays / 365.25, 2) * mStar, 1 / 3);
      if (seff === null) seff = lum / Math.max(1e-6, aAu * aAu);
      if (teq === null) {
        const aRsun = aAu * 215.032;
        teq = teff * Math.sqrt(radiusRsun / Math.max(0.1, 2 * aRsun)) * Math.pow(0.7, 0.25);
      }
    }

    const tSurfEst = teq !== null ? teq + 33 : null; // Earth-like +33K greenhouse reference
    const inConservativeHz = seff !== null && seff >= 0.25 && seff <= 1.05;
    const inOptimisticHz = seff !== null && seff >= 0.18 && seff <= 1.65;

    let zoneLabel = 'UNKNOWN';
    let zoneTone = 'muted';
    if (seff !== null) {
      if (inConservativeHz) {
        zoneLabel = 'CONSERVATIVE HABITABLE ZONE';
        zoneTone = 'green';
      } else if (inOptimisticHz) {
        zoneLabel = 'OPTIMISTIC HABITABLE ZONE';
        zoneTone = 'cyan';
      } else if (seff > 1.65) {
        zoneLabel = seff > 15 ? 'SCORCHED INNER ORBIT' : 'INNER VENUS-LIKE ZONE';
        zoneTone = 'amber';
      } else {
        zoneLabel = 'OUTER COLD / FROZEN ZONE';
        zoneTone = 'cyan';
      }
    }

    let worldClass = 'UNKNOWN';
    let estMassEarth = null;
    let estGravityG = null;
    if (rp !== null) {
      if (rp < 0.85) worldClass = 'SUB-EARTH (ROCKY)';
      else if (rp <= 1.55) worldClass = 'EARTH-SIZED TERRESTRIAL';
      else if (rp <= 2.15) worldClass = 'SUPER-EARTH / MINI-NEPTUNE GAP';
      else if (rp <= 4.0) worldClass = 'SUB-NEPTUNE (VOLATILE ENVELOPE)';
      else worldClass = 'GAS / ICE GIANT';

      estMassEarth = rp <= 1.6 ? Math.pow(rp, 3.65) : 2.69 * Math.pow(rp, 0.93);
      estGravityG = estMassEarth / Math.max(0.05, rp * rp);
    }

    const lockPeriodCutoff = mStar < 0.60 ? 35 : (mStar < 0.85 ? 22 : 13);
    const likelyTidallyLocked = periodDays !== null && periodDays < lockPeriodCutoff;
    return {
      idx,
      passNum: p.pass ?? idx + 1,
      status: String(p.status || 'NULL').toUpperCase(),
      periodDays,
      depthPpm,
      snr: safeNum(p.snr, null),
      rp,
      aAu,
      seff,
      teq,
      tSurfEst,
      inConservativeHz,
      inOptimisticHz,
      zoneLabel,
      zoneTone,
      worldClass,
      estMassEarth,
      estGravityG,
      likelyTidallyLocked,
    };
  };

  const allWorlds = passes
    .map((p, i) => enrichPass(p, i))
    .filter((w) => w && w.periodDays !== null && w.periodDays > 0);
  const primary = enrichPass(pass, Math.max(0, passes.indexOf(pass))) || allWorlds[0] || null;
  const anyInHz = allWorlds.some((w) => w.inConservativeHz || w.inOptimisticHz);

  const flareCount = (target?.sectors || []).reduce((acc, s) => acc + ((s.lightcurve?.flareT || []).length), 0);
  const rotTriggered = Boolean(target?.rotationSpectrum?.triggered);

  return {
    target,
    astro,
    teff,
    radiusRsun,
    mStar,
    lum,
    hzInnerAu: astro.hzInnerAu || 0.95 * Math.sqrt(Math.max(1e-6, lum)),
    hzOuterAu: astro.hzOuterAu || 1.67 * Math.sqrt(Math.max(1e-6, lum)),
    primary,
    allWorlds,
    anyInHz,
    flareCount,
    rotTriggered,
  };
}

export class HzDossierModal {
  constructor(getContext, buildShareUrl = null) {
    this.getContext = getContext;
    this.buildShareUrl = buildShareUrl;
    this.modalEl = document.getElementById('modal-hz-dossier');
    this.backdropEl = document.getElementById('hz-dossier-backdrop');
    this.btnClose = document.getElementById('btn-close-hz-dossier');
    this.btnShare = document.getElementById('btn-share-dossier');

    this.titleEl = document.getElementById('hz-dossier-title');
    this.subEl = document.getElementById('hz-dossier-sub');
    this.badgeEl = document.getElementById('hz-dossier-zone-badge');
    this.eventBannerEl = document.getElementById('hz-dossier-event-banner');
    this.passTabsEl = document.getElementById('hz-dossier-pass-tabs');
    this.storyEl = document.getElementById('hz-dossier-story');
    this.metricsEl = document.getElementById('hz-dossier-metrics');
    this.waterGaugeEl = document.getElementById('hz-water-gauge');
    this.roadmapEl = document.getElementById('hz-dossier-roadmap');

    this.scaleCanvas = document.getElementById('canvas-hz-scale');
    this.orbitsCanvas = document.getElementById('canvas-hz-orbits');
    this.skyviewCanvas = document.getElementById('canvas-hz-skyview');
    this.skyviewGlCanvas = document.getElementById('canvas-hz-skyview-gl');
    this.skyviewWrap = document.getElementById('hzd-skyview-wrap');
    this.btnExpandSkyview = document.getElementById('btn-expand-hzd-skyview');
    this.skyview3d = null;

    this._open = false;
    this._overrideCtx = null;
    this._activePassIdx = null;
    this._bindEvents();
  }

  _bindEvents() {
    this.btnClose?.addEventListener('click', () => this.close());
    this.backdropEl?.addEventListener('click', () => this.close());
    this.btnShare?.addEventListener('click', async () => {
      const baseCtx = this.getContext ? this.getContext() : {};
      const run = this._overrideCtx?.run || baseCtx?.run;
      const target = this._overrideCtx?.target || baseCtx?.target;
      const url = this.buildShareUrl
        ? this.buildShareUrl({ runId: run?.runId, ticId: target?.ticId, dossier: true })
        : window.location.href;
      const ok = await copyToClipboard(url);
      if (ok && this.btnShare) {
        this.btnShare.textContent = 'COPIED ✓';
        this.btnShare.classList.add('is-copied');
        setTimeout(() => {
          this.btnShare.textContent = 'COPY LINK ↗';
          this.btnShare.classList.remove('is-copied');
        }, 1600);
      }
    });
    window.addEventListener('resize', () => {
      if (this._open) this.render();
    });
  }

  isOpen() {
    return this._open;
  }

  open(overrideCtx = null) {
    if (!this.modalEl) return;
    this._overrideCtx = overrideCtx || null;
    this._activePassIdx = overrideCtx?.passIdx ?? null;
    this._open = true;
    this.modalEl.classList.remove('hidden');
    requestAnimationFrame(() => this.render());
  }

  close() {
    this._open = false;
    this._overrideCtx = null;
    this._activePassIdx = null;
    this.skyview3d?.stop();
    this.modalEl?.classList.add('hidden');
  }

  getViewContext() {
    const baseCtx = this.getContext ? this.getContext() : {};
    return {
      ...baseCtx,
      ...this._overrideCtx,
      selectedPassIdx: this._activePassIdx ?? baseCtx.selectedPassIdx,
    };
  }

  render() {
    const { target, selectedPassIdx } = this.getViewContext();
    if (!target) return;

    const info = computePlanetHabitability(target, selectedPassIdx);
    const w = info.primary;
    const astro = info.astro;

    if (this.titleEl) {
      this.titleEl.textContent = `WORLD & HABITABLE ZONE DOSSIER // ${astro.starName.toUpperCase()}`;
    }
    if (this.subEl) {
      const lyStr = astro.distLy !== null ? `${astro.distLy.toFixed(1)} LY (${astro.photonYearLabel})` : 'DISTANCE UNLISTED';
      this.subEl.textContent = `${astro.constellation.name} · ${astro.spectral} (${Math.round(info.teff)} K, ${fmtNum(info.radiusRsun, 3)} R☉) · ${lyStr} · PHOTOMETRY MODEL ESTIMATE (NOT CONFIRMED)`;
    }
    if (this.badgeEl) {
      if (w) {
        this.badgeEl.textContent = w.zoneLabel;
        this.badgeEl.className = `chip chip-${w.zoneTone === 'muted' ? 'cyan' : w.zoneTone}`;
      } else {
        this.badgeEl.textContent = 'NO TRANSIT SIGNAL';
        this.badgeEl.className = 'chip';
      }
    }

    this._renderEventBanner();
    this._renderPassTabs(info);
    this._renderStoryAndMetrics(info);
    this._renderWaterGauge(info);
    this._renderRoadmap(info);
    this._drawScaleComparison(info);
    this._drawOrbitComparison(info);
    if (this.skyviewGlCanvas && !this.skyview3d) {
      this.skyview3d = new WebGLSkyViewRenderer(this.skyviewGlCanvas, this.skyviewCanvas, this.skyviewWrap);
    }
    if (this.btnExpandSkyview) this.btnExpandSkyview.hidden = !this.skyview3d?.ready;
    if (this.skyview3d?.ready) {
      this.skyview3d.setScene(info);
    } else {
      this._drawSurfaceSkyView(info);
    }
  }

  _renderEventBanner() {
    if (!this.eventBannerEl) return;
    const ev = this._overrideCtx?.eventContext;
    if (!ev) {
      this.eventBannerEl.classList.add('hidden');
      this.eventBannerEl.innerHTML = '';
      return;
    }
    this.eventBannerEl.className = `hzd-event-banner tone-${ev.tone || 'cyan'}`;
    this.eventBannerEl.innerHTML = `
      <div class="hzd-ev-copy">
        <span class="hzd-ev-eyebrow">${escapeHtml(ev.eyebrow)}</span>
        <span class="hzd-ev-summary">${escapeHtml(ev.summary)}</span>
      </div>
      ${ev.onJump ? `<button type="button" class="hf-action" id="btn-hzd-jump-star">JUMP TO STAR IN CONSOLE ↗</button>` : ''}
    `;
    document.getElementById('btn-hzd-jump-star')?.addEventListener('click', () => {
      const fn = ev.onJump;
      this.close();
      fn?.();
    });
  }

  _renderPassTabs(info) {
    if (!this.passTabsEl) return;
    if (info.allWorlds.length <= 1) {
      this.passTabsEl.classList.add('hidden');
      this.passTabsEl.innerHTML = '';
      return;
    }
    this.passTabsEl.classList.remove('hidden');
    const activeIdx = info.primary?.idx ?? 0;
    this.passTabsEl.innerHTML = `<span class="hzd-tabs-lbl">WORLDS IN SYSTEM:</span>` + info.allWorlds.map((pl) => {
      const hzStar = (pl.inConservativeHz || pl.inOptimisticHz) ? ' ★ HZ' : '';
      return `<button type="button" class="mini-btn ${pl.idx === activeIdx ? 'active' : ''}" data-hzd-pass="${pl.idx}">P${pl.passNum} · ${pl.periodDays.toFixed(2)}d${pl.rp ? ` · ${pl.rp.toFixed(1)}R⊕` : ''}${hzStar}</button>`;
    }).join('');
    this.passTabsEl.querySelectorAll('button[data-hzd-pass]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._activePassIdx = Number(btn.dataset.hzdPass);
        this.render();
      });
    });
  }

  _renderStoryAndMetrics(info) {
    const w = info.primary;
    const astro = info.astro;

    if (this.storyEl) {
      const lyPhrase = astro.distLy !== null
        ? `Light captured by NASA TESS left this star in <strong>${escapeHtml(astro.photonYearLabel)}</strong> (${astro.distLy.toFixed(1)} light-years away in ${escapeHtml(astro.constellation.name)}).`
        : `Located in the constellation <strong>${escapeHtml(astro.constellation.name)}</strong>.`;

      const radioPhrase = astro.distLy !== null
        ? (astro.distLy <= 90
          ? ` Earth's earliest 1936 television broadcasts already reached this system around <strong>${1936 + Math.round(astro.distLy)}</strong>.`
          : ` Humanity's 90-light-year radio bubble has not yet reached this star.`)
        : '';

      let worldPhrase = `No vetted planetary transit signal is locked on this target yet; the host star's conservative Habitable Zone lies between <strong>${info.hzInnerAu.toFixed(3)}–${info.hzOuterAu.toFixed(3)} AU</strong> (orbital periods of <strong>${astro.hzPeriodInnerD ? Math.round(astro.hzPeriodInnerD) : '—'}–${astro.hzPeriodOuterD ? Math.round(astro.hzPeriodOuterD) : '—'} days</strong>).`;

      if (w) {
        const yrText = w.periodDays < 15
          ? `just <strong>${w.periodDays.toFixed(2)} Earth days</strong> (${Math.round(365.25 / w.periodDays)} local years per Earth year)`
          : `<strong>${w.periodDays.toFixed(2)} Earth days</strong>`;

        const hzDesc = w.inConservativeHz
          ? `Its estimated stellar irradiation (<strong>${fmtNum(w.seff, 2)}× Earth</strong>) places it squarely inside the <strong>Conservative Habitable Zone</strong> — where an Earth-like atmosphere could potentially support surface liquid water.`
          : w.inOptimisticHz
            ? `Its irradiation (<strong>${fmtNum(w.seff, 2)}× Earth</strong>) places it on the edge of the <strong>Optimistic Habitable Zone</strong>.`
            : w.seff > 1.65
              ? `Receiving <strong>${fmtNum(w.seff, 1)}× Earth's sunlight</strong> (T_eq ≈ ${Math.round(w.teq)} K), it orbits well inside the Habitable Zone — likely too hot for surface liquid water, closer to a super-heated Venus or lava world.`
              : `Receiving <strong>${fmtNum(w.seff, 2)}× Earth's sunlight</strong>, it orbits beyond the snow-side edge of the Habitable Zone.`;

        const lockNote = w.likelyTidallyLocked
          ? ` Because it orbits closely around a cool ${astro.spectral} dwarf, tidal forces likely lock one hemisphere in permanent daylight and the other in perpetual night — making the <strong>twilight terminator ring</strong> the most temperate band.`
          : '';

        worldPhrase = `Signal <strong>P${w.passNum}</strong> implies a <strong>${w.rp ? w.rp.toFixed(2) : '—'} R⊕</strong> ${escapeHtml(w.worldClass.toLowerCase())} completing one orbit in ${yrText}. ${hzDesc}${lockNote}`;
      }

      this.storyEl.innerHTML = `<p>${lyPhrase}${radioPhrase}</p><p>${worldPhrase}</p>`;
    }

    if (this.metricsEl) {
      const flareEnv = info.flareCount > 2 || info.rotTriggered
        ? `<span style="color:${COLORS.amber}">ACTIVE (${info.flareCount} flares · UV risk)</span>`
        : `<span style="color:${COLORS.green}">RELATIVELY QUIET (${info.flareCount} flares)</span>`;

      const items = [
        { k: 'WORLD RADIUS', v: w?.rp ? `${w.rp.toFixed(2)} R⊕` : '—', sub: w?.worldClass || 'NO TRANSIT' },
        { k: 'INSOLATION (S_EFF)', v: w?.seff ? `${w.seff >= 10 ? w.seff.toFixed(1) : w.seff.toFixed(2)}× Earth` : '—', sub: 'HZ = 0.25–1.05× Earth' },
        { k: 'EQUILIBRIUM TEMP', v: w?.teq ? `${Math.round(w.teq)} K (${Math.round(w.teq - 273)}°C)` : '—', sub: w?.tSurfEst ? `w/ Earth +33K GHG: ${Math.round(w.tSurfEst - 273)}°C` : 'A=0.3 · e=0 EST' },
        { k: 'ORBITAL YEAR', v: w?.periodDays ? `${w.periodDays.toFixed(2)} days` : '—', sub: w?.aAu ? `Semi-major axis ${w.aAu.toFixed(4)} AU` : 'Kepler 3rd Law' },
        { k: 'TIDAL LOCKING', v: w ? (w.likelyTidallyLocked ? 'LIKELY LOCKED' : 'FREE ROTATION') : '—', sub: w?.likelyTidallyLocked ? 'Permanent day & night sides' : 'Day/night cycle expected' },
        { k: 'EST. SURFACE GRAVITY', v: w?.estGravityG ? `~${w.estGravityG.toFixed(2)} g` : '—', sub: w?.estMassEarth ? `Model mass ~${w.estMassEarth.toFixed(1)} M⊕` : 'Mass-Radius prior' },
        { k: 'STAR HZ RANGE', v: `${info.hzInnerAu.toFixed(3)}–${info.hzOuterAu.toFixed(3)} AU`, sub: `Period ${astro.hzPeriodInnerD ? Math.round(astro.hzPeriodInnerD) : '—'}–${astro.hzPeriodOuterD ? Math.round(astro.hzPeriodOuterD) : '—'} d` },
        { k: 'SPACE WEATHER', v: flareEnv, sub: info.rotTriggered ? 'Fast spotted stellar rotator' : 'Low flare cadence in TESS' },
      ];

      this.metricsEl.innerHTML = items.map((it) => `
        <div class="hzd-metric">
          <div class="hzd-m-k">${escapeHtml(it.k)}</div>
          <div class="hzd-m-v">${it.v}</div>
          <div class="hzd-m-sub">${escapeHtml(it.sub)}</div>
        </div>
      `).join('');
    }
  }

  _renderWaterGauge(info) {
    if (!this.waterGaugeEl) return;
    const w = info.primary;
    const tSurf = w?.tSurfEst ?? null;
    const pct = tSurf !== null ? clamp(((tSurf - 120) / (900 - 120)) * 100, 2, 98) : null;
    const liqLeft = ((273 - 120) / (900 - 120)) * 100;
    const liqWidth = ((373 - 273) / (900 - 120)) * 100;
    const earthPct = ((288 - 120) / (900 - 120)) * 100;

    this.waterGaugeEl.innerHTML = `
      <div class="hzd-gauge-head">
        <span>LIQUID WATER SURFACE TEMPERATURE WINDOW <span class="muted">(MODEL: T_eq + 33K EARTH GREENHOUSE)</span></span>
        <span style="color:${tSurf && tSurf >= 260 && tSurf <= 375 ? COLORS.green : COLORS.inkSec}">
          ${tSurf !== null ? `EST. T_SURF ${Math.round(tSurf)} K (${Math.round(tSurf - 273)}°C)` : 'NO SIGNAL'}
        </span>
      </div>
      <div class="hzd-water-track">
        <div class="hzd-water-zone" style="left:${liqLeft.toFixed(1)}%;width:${liqWidth.toFixed(1)}%" title="Liquid Water Window (273–373 K / 0–100°C at 1 atm)"></div>
        <div class="hzd-earth-tick" style="left:${earthPct.toFixed(1)}%" title="Earth Mean Surface Temp (288 K / 15°C)"><span>⊕ 15°C</span></div>
        ${pct !== null ? `<div class="hzd-world-pin" style="left:${pct.toFixed(1)}%"><span>THIS WORLD</span></div>` : ''}
      </div>
      <div class="hzd-water-labels">
        <span>120 K · FROZEN ICE</span>
        <span style="color:${COLORS.green}">273–373 K · LIQUID WATER</span>
        <span>900 K+ · MOLTEN / STEAM</span>
      </div>
    `;
  }

  _renderRoadmap(info) {
    if (!this.roadmapEl) return;
    const target = info.target || {};
    const st = String(target.status || 'NULL').toUpperCase();
    const screenPass = ['CANDIDATE', 'PROMISING'].includes(st);
    const deepDone = Boolean(target.deepVet?.tpf || target.deepVet?.holdout);
    const holdoutPass = String(target.deepVet?.holdout?.status || '').toLowerCase() === 'pass';
    const sv = target.statValidation || null;
    const svDone = Boolean(sv && sv.statValidated);
    const ma = sv?.mandelAgol || null;
    const tri = sv?.triceratops || null;
    const dr4 = target.gaiaDr4 || sv?.gaiaDr4 || null;
    const fr = target.followupReadiness || sv?.followupReadiness || null;
    const dr4Txt = dr4 && dr4.status === 'ok'
      ? ` · Gaia DR4 ${String(dr4.gates?.overall || '').toUpperCase()} (RUWE=${fmtNum(dr4.ruwe, 2)}, ${dr4.noveltyStatus || 'NOVEL'})`
      : '';
    const frTxt = fr && fr.tier ? ` · ${fr.tier.replaceAll('_', ' ')} (${(fr.recommendedAction || '').replaceAll('_', ' ')})` : '';
    const svNote = sv
      ? `${sv.verdict} · b=${fmtNum(ma?.impactParamB, 2)} (P_U=${fmtNum((ma?.uShapeProb ?? 0) * 100, 0)}%), ρ_tr=${fmtNum(ma?.rhoTransitGcm3, 2)} g/cm³ (z=${fmtNum(ma?.zRho, 1)}σ) · FPP_raw=${fmtNum(tri?.fppRawMean, 4)}${tri?.fppMulti20 != null ? `, FPP_20×=${fmtNum(tri.fppMulti20, 4)}` : ''}, NFPP=${fmtNum(tri?.nfppMean, 5)}${dr4Txt}${frTxt}`
      : 'Needs limb-darkened Mandel–Agol MCMC fit + TRICERATOPS FPP (<0.015) & NFPP (<0.001) + Gaia DR4 NSS screen';

    const steps = [
      { done: screenPass, label: '01. TESS 8-Gate Screening', note: screenPass ? `Passed (${st})` : `Current status: ${st}` },
      { done: holdoutPass, label: '02. Fit-Blind Holdout & 11×11 TPF', note: deepDone ? (holdoutPass ? 'Holdout & pixel centroid verified' : 'Deep-vet reviewed / holdout pending or failed') : 'Needs multi-sector blind holdout + TPF diff' },
      { done: svDone, label: '03. Statistical Validation (Mandel–Agol + TRICERATOPS + Gaia DR4)', note: svNote },
      { done: false, label: '04. Radial Velocity Mass (Ground)', note: 'Required for dynamical mass confirmation (separates rocky planet from sub-Neptune or binary)' },
      { done: false, label: '05. JWST Transmission Spectroscopy', note: 'Required to detect atmosphere, H₂O / CO₂ / CH₄, and true surface habitability' },
    ];

    this.roadmapEl.innerHTML = steps.map((s) => `
      <div class="hzd-road-step ${s.done ? 'done' : ''}">
        <span class="hzd-road-check">${s.done ? '✓' : '○'}</span>
        <div>
          <div class="hzd-road-title">${escapeHtml(s.label)}</div>
          <div class="hzd-road-note">${escapeHtml(s.note)}</div>
        </div>
      </div>
    `).join('');
  }

  // Visual 1: True-to-Scale Textured Planetary Globes (Mars · Earth · This World · Neptune) + Host Star vs Sun
  _drawScaleComparison(info) {
    const res = setupHiDPICanvas(this.scaleCanvas);
    if (!res) return;
    const { ctx, w, h } = res;

    // Deep space radial vignette backdrop
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.45, 10, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
    bgGrad.addColorStop(0, '#0D1420');
    bgGrad.addColorStop(1, '#06090F');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle engineering grid + faint background stars
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.36)';
    ctx.lineWidth = 0.7;
    for (let x = 24; x < w; x += 28) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let y = 24; y < h; y += 28) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let i = 0; i < 24; i++) {
      const sx = (((i * 97.3 + 13.1) % 1) + 1) % 1 * w;
      const sy = (((i * 53.7 + 7.9) % 1) + 1) % 1 * (h * 0.72);
      ctx.fillStyle = `rgba(226, 232, 240, ${(0.12 + (i % 4) * 0.08).toFixed(2)})`;
      ctx.fillRect(sx, sy, 1, 1);
    }

    const planet = info.primary;
    const rp = clamp(planet?.rp || 1.2, 0.35, 8.0);
    const maxR = Math.max(3.88, rp);
    const pxPerRe = Math.min((h * 0.27) / maxR, 26);
    const seed = (Number(String(info.target?.ticId || '2457').replace(/\D/g, '')) || 2457) % 997;
    const worldPm = evaluatePlanetPhysicalModel({
      rp: planet?.rp || 1.2,
      teq: planet?.teq ?? 450,
      seff: planet?.seff ?? null,
      periodDays: planet?.periodDays ?? null,
      aAu: planet?.aAu ?? null,
      mStar: info.mStar || 0.55,
      massEarth: planet?.estMassEarth ?? null,
      gEarth: planet?.estGravityG ?? null,
      seed,
    });

    const drawTexturedGlobe = (cx, cy, rPx, style, highlight = false, teqVal = 300, rpVal = 1.0) => {
      const r = Math.max(4, rPx);

      // Optional rear ring arc: ONLY when Hill sphere & temperature support rings (or Solar System Neptune reference!)
      const hasRing = (style === 'world' && worldPm.ringType !== 'none') || style === 'neptune';
      const isSilicateRing = style === 'world' && worldPm.ringType === 'silicate';
      if (hasRing && r >= 10) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-0.26);
        ctx.strokeStyle = style === 'neptune'
          ? 'rgba(125, 211, 252, 0.22)'
          : isSilicateRing
          ? 'rgba(168, 134, 102, 0.34)'
          : 'rgba(226, 236, 248, 0.48)';
        ctx.lineWidth = Math.max(1.2, r * (isSilicateRing ? 0.09 : 0.12));
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 1.75, r * 0.36, 0, Math.PI, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Soft outer atmospheric bloom (suppressed on airless stripped rocky worlds!)
      const showAtmoGlow = style === 'earth' || style === 'neptune' || (style === 'world' && worldPm.atmoRetained > 0.15);
      if (showAtmoGlow) {
        const atmoCol = style === 'earth' ? 'rgba(56, 189, 248, 0.28)'
          : style === 'neptune' ? 'rgba(56, 189, 248, 0.24)'
          : (rpVal > 1.95 && teqVal >= 880) ? 'rgba(139, 92, 246, 0.30)'
          : teqVal >= 900 ? 'rgba(249, 115, 22, 0.24)'
          : (teqVal >= 185 && teqVal <= 365) ? 'rgba(52, 211, 153, 0.28)'
          : (rpVal <= 1.95 && teqVal > 365) ? 'rgba(245, 158, 11, 0.26)'
          : 'rgba(56, 189, 248, 0.24)';
        const glow = ctx.createRadialGradient(cx, cy, r * 0.86, cx, cy, r * 1.30);
        glow.addColorStop(0, atmoCol);
        glow.addColorStop(1, 'rgba(6, 9, 15, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.30, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();

      // Base illuminated sphere fill (chemically & thermally accurate!)
      const baseGrad = ctx.createRadialGradient(cx - r * 0.34, cy - r * 0.30, r * 0.06, cx, cy, r * 1.05);
      if (style === 'mars') {
        baseGrad.addColorStop(0, '#FDBA74');
        baseGrad.addColorStop(0.55, '#C25322');
        baseGrad.addColorStop(1, '#3B1206');
      } else if (style === 'earth') {
        baseGrad.addColorStop(0, '#38BDF8');
        baseGrad.addColorStop(0.55, '#1D4ED8');
        baseGrad.addColorStop(1, '#0A193B');
      } else if (style === 'neptune') {
        baseGrad.addColorStop(0, '#67E8F9');
        baseGrad.addColorStop(0.5, '#0284C7');
        baseGrad.addColorStop(1, '#082F49');
      } else if (rpVal > 1.95 && teqVal >= 880) {
        // Dark low-albedo Na/K hot giant with warm thermal glow
        baseGrad.addColorStop(0, '#6D28D9');
        baseGrad.addColorStop(0.52, '#2E1065');
        baseGrad.addColorStop(1, '#090612');
      } else if (rpVal > 1.95 && teqVal >= 620) {
        // Warm hazy sub-Neptune / giant
        baseGrad.addColorStop(0, '#FDE68A');
        baseGrad.addColorStop(0.52, '#B45309');
        baseGrad.addColorStop(1, '#291508');
      } else if (rpVal > 1.95) {
        // Cool/warm methane sub-Neptune / ice giant
        baseGrad.addColorStop(0, '#A5F3FC');
        baseGrad.addColorStop(0.52, '#0284C7');
        baseGrad.addColorStop(1, '#082F49');
      } else if (worldPm.isAirlessStripped) {
        // Stripped bare cratered lunar/Mercury regolith
        baseGrad.addColorStop(0, '#94A3B8');
        baseGrad.addColorStop(0.55, '#475569');
        baseGrad.addColorStop(1, '#0F172A');
      } else if (teqVal <= 185) {
        baseGrad.addColorStop(0, '#F0F9FF');
        baseGrad.addColorStop(0.58, '#7DD3FC');
        baseGrad.addColorStop(1, '#1E3A5F');
      } else if (teqVal <= 365) {
        baseGrad.addColorStop(0, '#38BDF8');
        baseGrad.addColorStop(0.55, '#0F5288');
        baseGrad.addColorStop(1, '#071B33');
      } else if (teqVal < 900) {
        baseGrad.addColorStop(0, '#FDE68A');
        baseGrad.addColorStop(0.55, '#B45309');
        baseGrad.addColorStop(1, '#2D1004');
      } else {
        baseGrad.addColorStop(0, '#78350F');
        baseGrad.addColorStop(0.55, '#3B1510');
        baseGrad.addColorStop(1, '#140707');
      }
      ctx.fillStyle = baseGrad;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

      // Procedural surface detail inside clipped globe
      if (style === 'world' && worldPm.isAirlessStripped) {
        // Airless cratered regolith (Mercury/Moon craters)
        ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
        for (const [px, py, cr] of [[-0.28, -0.14, 0.22], [0.24, 0.16, 0.18], [-0.08, 0.34, 0.14], [0.18, -0.32, 0.12]]) {
          ctx.beginPath();
          ctx.arc(cx + px * r, cy + py * r, cr * r, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (style === 'earth' || (style === 'world' && rpVal <= 1.95 && teqVal > 185 && teqVal <= 365)) {
        // Continents + emerald vegetation
        ctx.fillStyle = style === 'earth' ? 'rgba(34, 160, 88, 0.78)' : 'rgba(16, 185, 129, 0.76)';
        const patches = style === 'earth'
          ? [[-0.28, -0.18, 0.34, 0.22, -0.3], [0.22, 0.14, 0.30, 0.28, 0.2], [-0.15, 0.32, 0.24, 0.14, 0.1]]
          : [[-0.22, -0.10, 0.38, 0.24, 0.25], [0.18, -0.24, 0.26, 0.18, -0.3], [0.10, 0.26, 0.30, 0.16, 0.15]];
        for (const [px, py, rx, ry, rot] of patches) {
          ctx.beginPath();
          ctx.ellipse(cx + px * r, cy + py * r, rx * r, ry * r, rot, 0, Math.PI * 2);
          ctx.fill();
        }
        // Polar ice cap
        ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
        ctx.beginPath();
        ctx.ellipse(cx, cy - r * 0.86, r * 0.48, r * 0.16, 0, 0, Math.PI * 2);
        ctx.fill();
        // Swirling translucent cloud bands
        ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
        ctx.beginPath();
        ctx.ellipse(cx - r * 0.12, cy - r * 0.28, r * 0.56, r * 0.11, -0.15, 0, Math.PI * 2);
        ctx.ellipse(cx + r * 0.18, cy + r * 0.18, r * 0.48, r * 0.09, 0.12, 0, Math.PI * 2);
        ctx.fill();
      } else if (style === 'neptune' || (style === 'world' && rpVal > 1.95)) {
        // Zonal jet bands + storm oval (tinted by chemistry: hot Na/K vs warm haze vs methane!)
        const isHotGiant = style === 'world' && teqVal >= 880;
        const isWarmHaze = style === 'world' && teqVal >= 620 && teqVal < 880;
        for (let b = -3; b <= 3; b++) {
          ctx.fillStyle = isHotGiant
            ? (b % 2 === 0 ? 'rgba(249, 115, 22, 0.24)' : 'rgba(15, 6, 32, 0.44)')
            : isWarmHaze
            ? (b % 2 === 0 ? 'rgba(254, 243, 199, 0.20)' : 'rgba(120, 53, 15, 0.30)')
            : (b % 2 === 0 ? 'rgba(224, 242, 254, 0.18)' : 'rgba(12, 74, 110, 0.28)');
          ctx.fillRect(cx - r, cy + (b * 0.24 - 0.06) * r, r * 2, r * 0.13);
        }
        ctx.fillStyle = style === 'neptune' ? 'rgba(14, 116, 144, 0.65)' : (isHotGiant ? 'rgba(251, 146, 60, 0.55)' : 'rgba(253, 224, 171, 0.45)');
        ctx.beginPath();
        ctx.ellipse(cx - r * 0.18, cy + r * 0.18, r * 0.24, r * 0.11, -0.1, 0, Math.PI * 2);
        ctx.fill();
      } else if (style === 'mars') {
        ctx.fillStyle = 'rgba(124, 45, 18, 0.45)';
        ctx.beginPath();
        ctx.ellipse(cx + r * 0.10, cy + r * 0.08, r * 0.42, r * 0.18, 0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(248, 250, 252, 0.72)';
        ctx.beginPath();
        ctx.ellipse(cx, cy - r * 0.88, r * 0.32, r * 0.12, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (style === 'world' && teqVal >= 900) {
        // Glowing incandescent lava fissures
        ctx.strokeStyle = 'rgba(251, 146, 60, 0.88)';
        ctx.lineWidth = Math.max(1, r * 0.07);
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.55, cy - r * 0.2);
        ctx.quadraticCurveTo(cx - r * 0.05, cy + r * 0.15, cx + r * 0.42, cy - r * 0.12);
        ctx.moveTo(cx - r * 0.20, cy + r * 0.48);
        ctx.quadraticCurveTo(cx + r * 0.12, cy + r * 0.10, cx + r * 0.50, cy + r * 0.32);
        ctx.stroke();
      } else if (style === 'world' && teqVal <= 185) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.6, cy - r * 0.1); ctx.lineTo(cx + r * 0.5, cy + r * 0.25);
        ctx.moveTo(cx - r * 0.3, cy + r * 0.5); ctx.lineTo(cx + r * 0.4, cy - r * 0.35);
        ctx.stroke();
      }

      // 3D crescent terminator shading (sun from upper-left)
      const shad = ctx.createRadialGradient(cx - r * 0.42, cy - r * 0.34, r * 0.35, cx + r * 0.15, cy + r * 0.18, r * 1.18);
      shad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      shad.addColorStop(0.62, 'rgba(3, 6, 14, 0.24)');
      shad.addColorStop(1, 'rgba(2, 5, 12, 0.84)');
      ctx.fillStyle = shad;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

      // Subtle atmospheric sunlit rim glint
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.32)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 0.6, Math.PI * 0.85, Math.PI * 1.65);
      ctx.stroke();
      ctx.restore();

      // Front half of ring over planet
      if (hasRing && r >= 10) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-0.26);
        ctx.strokeStyle = style === 'neptune'
          ? 'rgba(125, 211, 252, 0.35)'
          : isSilicateRing
          ? 'rgba(186, 148, 112, 0.56)'
          : 'rgba(232, 240, 252, 0.78)';
        ctx.lineWidth = Math.max(1.2, r * (isSilicateRing ? 0.09 : 0.12));
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 1.75, r * 0.36, 0, 0, Math.PI);
        ctx.stroke();
        ctx.restore();
      }

      if (highlight) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.70)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    };

    const baseY = h * 0.66;
    const teq = planet?.teq ?? 450;

    const bodies = [
      { name: 'MARS', r: 0.53, x: w * 0.13, style: 'mars', highlight: false },
      { name: 'EARTH', r: 1.00, x: w * 0.33, style: 'earth', highlight: false },
      { name: planet ? `P${planet.passNum} (${rp.toFixed(2)} R⊕)` : '1 R⊕ REF', r: rp, x: w * 0.57, style: 'world', highlight: true },
      { name: 'NEPTUNE', r: 3.88, x: w * 0.84, style: 'neptune', highlight: false },
    ];

    // Baseline ruler with subtle glow
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.65)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(14, baseY);
    ctx.lineTo(w - 14, baseY);
    ctx.stroke();

    for (const b of bodies) {
      const rPx = Math.max(4, b.r * pxPerRe);
      const cy = baseY - rPx - 2;
      drawTexturedGlobe(b.x, cy, rPx, b.style, b.highlight, teq, rp);

      ctx.fillStyle = b.highlight ? COLORS.ink : COLORS.muted;
      ctx.font = `${b.highlight ? 'bold ' : ''}8.5px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(b.name, b.x, baseY + 14);
      ctx.fillStyle = COLORS.dim;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.fillText(`${b.r.toFixed(2)} R⊕`, b.x, baseY + 25);
    }
    ctx.textAlign = 'left';

    // Top-left glowing Host Star vs dashed Sun mini-scale badge
    const sCol = starColorFromTeff(info.teff);
    const sunR = 13;
    const hostR = clamp(sunR * info.radiusRsun, 3.5, 20);
    const sGlow = ctx.createRadialGradient(28, 25, hostR * 0.2, 28, 25, hostR * 2.1);
    sGlow.addColorStop(0, sCol.hex);
    sGlow.addColorStop(1, 'rgba(6, 9, 15, 0)');
    ctx.fillStyle = sGlow;
    ctx.beginPath();
    ctx.arc(28, 25, hostR * 2.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(241, 245, 249, 0.42)';
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.arc(28, 25, sunR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    const sDisk = ctx.createRadialGradient(26, 23, hostR * 0.1, 28, 25, hostR);
    sDisk.addColorStop(0, '#FFFDF5');
    sDisk.addColorStop(0.65, sCol.hex);
    sDisk.addColorStop(1, '#7C2D12');
    ctx.fillStyle = sDisk;
    ctx.beginPath();
    ctx.arc(28, 25, hostR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = COLORS.inkSec;
    ctx.font = '8px "JetBrains Mono", monospace';
    ctx.fillText(`HOST STAR ${info.radiusRsun.toFixed(2)} R☉ vs SUN (DASHED)`, 50, 22);
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(`${Math.round(info.teff)} K · ${sCol.label} · L★ ${info.lum < 0.01 ? info.lum.toExponential(1) : info.lum.toFixed(3)} L☉`, 50, 33);
  }

  // Visual 2: Dual-Scale Habitable Zone Comparison (Our Solar System vs This Star System aligned by S_eff!)
  _drawOrbitComparison(info) {
    const res = setupHiDPICanvas(this.orbitsCanvas);
    if (!res) return;
    const { ctx, w, h } = res;

    ctx.fillStyle = '#070B12';
    ctx.fillRect(0, 0, w, h);

    // Subtle warm stellar glow spilling from left edge
    const sCol = starColorFromTeff(info.teff);
    const leftGlow = ctx.createLinearGradient(0, 0, w * 0.34, 0);
    leftGlow.addColorStop(0, info.teff < 4200 ? 'rgba(249, 115, 22, 0.16)' : 'rgba(253, 224, 71, 0.13)');
    leftGlow.addColorStop(1, 'rgba(7, 11, 18, 0)');
    ctx.fillStyle = leftGlow;
    ctx.fillRect(0, 0, w * 0.34, h);

    const padL = 78;
    const padR = 18;
    const plotW = Math.max(40, w - padL - padR);
    const logMax = Math.log10(150);
    const logMin = Math.log10(0.06);
    const sToX = (seff) => {
      const lv = Math.log10(clamp(seff, 0.06, 150));
      return padL + ((logMax - lv) / (logMax - logMin)) * plotW;
    };

    // Vertical log insolation guide hairlines
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
    ctx.lineWidth = 0.75;
    for (const sTick of [100, 10, 1, 0.25, 0.1]) {
      const x = sToX(sTick);
      ctx.beginPath(); ctx.moveTo(x, 18); ctx.lineTo(x, h - 18); ctx.stroke();
    }

    const optL = sToX(1.65);
    const optR = sToX(0.18);
    const conL = sToX(1.05);
    const conR = sToX(0.25);

    ctx.fillStyle = 'rgba(34, 197, 94, 0.08)';
    ctx.fillRect(optL, 18, optR - optL, h - 38);
    const hzGrad = ctx.createLinearGradient(conL, 0, conR, 0);
    hzGrad.addColorStop(0, 'rgba(34, 197, 94, 0.24)');
    hzGrad.addColorStop(0.5, 'rgba(16, 185, 129, 0.14)');
    hzGrad.addColorStop(1, 'rgba(34, 197, 94, 0.22)');
    ctx.fillStyle = hzGrad;
    ctx.fillRect(conL, 18, conR - conL, h - 38);
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.62)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(conL, 18); ctx.lineTo(conL, h - 20);
    ctx.moveTo(conR, 18); ctx.lineTo(conR, h - 20);
    ctx.stroke();

    ctx.fillStyle = COLORS.green;
    ctx.font = 'bold 7.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('HABITABLE ZONE', (conL + conR) * 0.5, 13);
    ctx.textAlign = 'left';

    const drawOrb = (x, y, r, col, ringWhite = false) => {
      const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(0.45, col);
      g.addColorStop(1, '#09101D');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      if (ringWhite) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    };

    // Row 1: OUR SOLAR SYSTEM
    const ySolar = h * 0.36;
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath(); ctx.moveTo(padL, ySolar); ctx.lineTo(w - padR, ySolar); ctx.stroke();
    ctx.fillStyle = COLORS.muted;
    ctx.font = 'bold 8px "JetBrains Mono", monospace';
    ctx.fillText('SOLAR SYS', 8, ySolar + 3);

    const solarBodies = [
      { name: 'MERC', seff: 6.67, col: '#94A3B8', r: 3.2 },
      { name: 'VENUS', seff: 1.91, col: '#F59E0B', r: 4.6 },
      { name: 'EARTH', seff: 1.00, col: '#38BDF8', r: 5.2 },
      { name: 'MARS', seff: 0.43, col: '#EF4444', r: 3.8 },
    ];
    for (const sb of solarBodies) {
      const x = sToX(sb.seff);
      drawOrb(x, ySolar, sb.r, sb.col, sb.name === 'EARTH');
      ctx.fillStyle = sb.name === 'EARTH' ? COLORS.ink : COLORS.muted;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(sb.name, x, ySolar - 9);
    }

    // Row 2: THIS STAR SYSTEM
    const yStar = h * 0.72;
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath(); ctx.moveTo(padL, yStar); ctx.lineTo(w - padR, yStar); ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = sCol.hex;
    ctx.font = 'bold 8px "JetBrains Mono", monospace';
    ctx.fillText(info.astro.starName.slice(0, 10), 8, yStar + 3);

    for (const pl of info.allWorlds.slice(0, 3)) {
      if (pl.seff === null) continue;
      const x = sToX(pl.seff);
      const col = pl.inConservativeHz ? COLORS.green : pl.inOptimisticHz ? COLORS.cyan : COLORS.amber;
      const r = clamp(3.8 + (pl.rp || 1.2) * 1.15, 4.5, 8.2);
      const halo = ctx.createRadialGradient(x, yStar, r * 0.5, x, yStar, r * 2.2);
      halo.addColorStop(0, pl.inConservativeHz ? 'rgba(34, 197, 94, 0.35)' : 'rgba(245, 158, 11, 0.28)');
      halo.addColorStop(1, 'rgba(7, 11, 18, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(x, yStar, r * 2.2, 0, Math.PI * 2); ctx.fill();

      drawOrb(x, yStar, r, col, true);

      ctx.fillStyle = col;
      ctx.font = 'bold 7.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`P${pl.passNum} (${pl.periodDays.toFixed(1)}d)`, x, yStar - r - 5);
    }

    // Bottom insolation axis ticks
    ctx.fillStyle = COLORS.dim;
    ctx.font = '7px "JetBrains Mono", monospace';
    for (const sTick of [100, 10, 1, 0.25, 0.1]) {
      const x = sToX(sTick);
      ctx.fillText(`${sTick}× S⊕`, x, h - 5);
    }
    ctx.textAlign = 'left';
  }

  // Visual 3: Photorealistic Planetary Sunrise / Sunset Horizon Vista (Biome-Aware + Mie Scattering + Reflections)
  _drawSurfaceSkyView(info) {
    const res = setupHiDPICanvas(this.skyviewCanvas);
    if (!res) return;
    const { ctx, w, h } = res;

    const pl = info.primary;
    const sCol = starColorFromTeff(info.teff);
    const aAu = pl?.aAu || info.hzInnerAu;
    const rStarAu = info.radiusRsun / 215.032;
    const angDiamDeg = 2 * Math.atan(rStarAu / Math.max(1e-4, aAu)) * (180 / Math.PI);
    const earthSunDeg = 0.533;
    const ratioVsSun = angDiamDeg / earthSunDeg;

    const teq = pl?.teq ?? 290;
    const rp = pl?.rp ?? 1.2;
    const biome = rp > 2.15 ? 'cloudsea'
      : teq > 620 ? 'lava'
      : teq <= 185 ? 'ice'
      : teq <= 365 ? 'ocean'
      : 'desert';

    const seed = (Number(String(info.target?.ticId || '2457').replace(/\D/g, '')) || 2457) % 997;
    const rand = (n) => {
      const v = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
      return v - Math.floor(v);
    };

    const horizonY = Math.round(h * 0.65);
    const sunRefPxR = 5.5;
    const starPxR = clamp(sunRefPxR * Math.pow(ratioVsSun, 0.66), 7, h * 0.31);
    const starCx = w * 0.42;
    const starCy = horizonY - starPxR * 0.46;

    // Physical twilight palette driven by host star Teff + planetary biome
    const isCoolM = info.teff < 3900;
    const isWarmK = info.teff >= 3900 && info.teff < 5200;
    const pal = biome === 'ice'
      ? {
          zenith: '#040814', mid: '#0F1E3A', low: '#2D4A6E', horizon: '#93C5FD',
          glowRgb: '186, 230, 253', cloudLit: '#E0F2FE', cloudDark: '#1E293B',
        }
      : biome === 'lava'
      ? {
          zenith: '#0B0609', mid: '#260E12', low: '#5C1C14', horizon: '#EA580C',
          glowRgb: '251, 146, 60', cloudLit: '#FDBA74', cloudDark: '#230D0D',
        }
      : isCoolM
      ? {
          zenith: '#070713', mid: '#1E1126', low: '#6B242B', horizon: '#E86A33',
          glowRgb: '249, 115, 62', cloudLit: '#FDBA74', cloudDark: '#1E1426',
        }
      : isWarmK
      ? {
          zenith: '#060A18', mid: '#18213D', low: '#7C383B', horizon: '#F59E56',
          glowRgb: '253, 186, 116', cloudLit: '#FED7AA', cloudDark: '#1E243B',
        }
      : {
          zenith: '#050B1C', mid: '#142B52', low: '#4B5B78', horizon: '#F6B97A',
          glowRgb: '254, 215, 170', cloudLit: '#FEF3C7', cloudDark: '#1E293B',
        };

    // 1. Multi-stop Rayleigh + twilight sky dome
    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0.0, pal.zenith);
    skyGrad.addColorStop(0.42, pal.mid);
    skyGrad.addColorStop(0.78, pal.low);
    skyGrad.addColorStop(1.0, pal.horizon);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, horizonY + 2);

    // 2. Upper-sky stars + faint twilight Milky Way dust
    ctx.save();
    for (let i = 0; i < 42; i++) {
      const sx = rand(i + 1) * w;
      const sy = rand(i + 91) * (horizonY * 0.62);
      const fade = clamp(1 - sy / (horizonY * 0.65), 0, 1);
      const distSun = Math.hypot(sx - starCx, sy - starCy);
      if (distSun < starPxR * 2.2) continue;
      const sz = rand(i + 201) > 0.82 ? 1.4 : 0.9;
      ctx.fillStyle = rand(i + 301) > 0.5
        ? `rgba(224, 242, 254, ${(0.58 * fade).toFixed(2)})`
        : `rgba(254, 240, 215, ${(0.48 * fade).toFixed(2)})`;
      ctx.fillRect(sx, sy, sz, sz);
    }
    ctx.restore();

    // Subtle upper-atmosphere emerald/violet aurora curtain on active/flaring M-dwarfs
    if ((info.flareCount > 0 || isCoolM) && biome !== 'lava') {
      ctx.save();
      const aurGrad = ctx.createLinearGradient(w * 0.08, 6, w * 0.34, horizonY * 0.45);
      aurGrad.addColorStop(0, 'rgba(16, 185, 129, 0)');
      aurGrad.addColorStop(0.45, 'rgba(34, 197, 94, 0.14)');
      aurGrad.addColorStop(0.75, 'rgba(139, 92, 246, 0.10)');
      aurGrad.addColorStop(1, 'rgba(16, 185, 129, 0)');
      ctx.fillStyle = aurGrad;
      ctx.beginPath();
      ctx.moveTo(w * 0.06, horizonY * 0.38);
      ctx.bezierCurveTo(w * 0.14, 10, w * 0.26, horizonY * 0.32, w * 0.36, 14);
      ctx.lineTo(w * 0.38, horizonY * 0.42);
      ctx.bezierCurveTo(w * 0.25, horizonY * 0.46, w * 0.14, horizonY * 0.24, w * 0.05, horizonY * 0.45);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Optional crescent sibling planet hanging in upper-left twilight sky for multi-planet systems!
    if (info.allWorlds.length > 1) {
      const mx = w * 0.18;
      const my = horizonY * 0.28;
      const mr = 5.5;
      ctx.save();
      ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pal.mid;
      ctx.beginPath();
      ctx.arc(mx - 2.3, my - 1.1, mr * 0.96, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3. Broad horizontal Mie forward-scattering sunrise/sunset horizon glow
    ctx.save();
    ctx.translate(starCx, horizonY);
    ctx.scale(2.6, 0.72);
    const mieGlow = ctx.createRadialGradient(0, -starPxR * 0.4, starPxR * 0.2, 0, -starPxR * 0.2, starPxR * 2.5);
    mieGlow.addColorStop(0, `rgba(${pal.glowRgb}, 0.72)`);
    mieGlow.addColorStop(0.38, `rgba(${pal.glowRgb}, 0.28)`);
    mieGlow.addColorStop(1, `rgba(${pal.glowRgb}, 0)`);
    ctx.fillStyle = mieGlow;
    ctx.beginPath();
    ctx.arc(0, 0, starPxR * 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 4. Photorealistic rising/setting host star (atmospheric refraction oblateness + limb darkening + horizon reddening)
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, horizonY + 1);
    ctx.clip();

    // Solar aureole
    const aureole = ctx.createRadialGradient(starCx, starCy, starPxR * 0.6, starCx, starCy, starPxR * 2.4);
    aureole.addColorStop(0, '#FFF7ED');
    aureole.addColorStop(0.28, `rgba(${pal.glowRgb}, 0.65)`);
    aureole.addColorStop(0.62, `rgba(${pal.glowRgb}, 0.16)`);
    aureole.addColorStop(1, `rgba(${pal.glowRgb}, 0)`);
    ctx.fillStyle = aureole;
    ctx.beginPath();
    ctx.arc(starCx, starCy, starPxR * 2.4, 0, Math.PI * 2);
    ctx.fill();

    // Refracted slightly flattened stellar disk near horizon
    ctx.save();
    ctx.translate(starCx, starCy);
    ctx.scale(1.05, 0.94);
    const diskGrad = ctx.createRadialGradient(0, -starPxR * 0.12, starPxR * 0.08, 0, 0, starPxR);
    diskGrad.addColorStop(0.0, '#FFFFFF');
    diskGrad.addColorStop(0.45, '#FFF3D6');
    diskGrad.addColorStop(0.78, sCol.hex);
    diskGrad.addColorStop(1.0, isCoolM ? '#9A1F14' : '#B45309');
    ctx.fillStyle = diskGrad;
    ctx.beginPath();
    ctx.arc(0, 0, starPxR, 0, Math.PI * 2);
    ctx.fill();

    // Subtle atmospheric extinction band across bottom of rising star
    const extGrad = ctx.createLinearGradient(0, starPxR * 0.2, 0, starPxR);
    extGrad.addColorStop(0, 'rgba(180, 50, 20, 0)');
    extGrad.addColorStop(1, 'rgba(120, 28, 12, 0.42)');
    ctx.fillStyle = extGrad;
    ctx.beginPath();
    ctx.arc(0, 0, starPxR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Subtle horizontal optical lens flare streak across star center
    const streak = ctx.createLinearGradient(starCx - starPxR * 3.0, starCy, starCx + starPxR * 3.0, starCy);
    streak.addColorStop(0, `rgba(${pal.glowRgb}, 0)`);
    streak.addColorStop(0.5, `rgba(255, 248, 235, 0.34)`);
    streak.addColorStop(1, `rgba(${pal.glowRgb}, 0)`);
    ctx.fillStyle = streak;
    ctx.fillRect(starCx - starPxR * 3.0, starCy - 1.2, starPxR * 6.0, 2.4);

    // 5. Realistic Multi-Layer Backlit Sunset Clouds (dark shadowed tops + incandescent sun-lit undersides!)
    const drawCloudDeck = (cx, cy, rw, rh, alpha) => {
      // Sun-lit golden/crimson lower rim
      ctx.fillStyle = pal.cloudLit;
      ctx.globalAlpha = alpha * 0.72;
      ctx.beginPath();
      ctx.ellipse(cx, cy + rh * 0.22, rw * 0.96, rh * 0.62, 0, 0, Math.PI * 2);
      ctx.ellipse(cx - rw * 0.45, cy + rh * 0.28, rw * 0.56, rh * 0.46, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + rw * 0.48, cy + rh * 0.26, rw * 0.52, rh * 0.44, 0, 0, Math.PI * 2);
      ctx.fill();
      // Shadowed slate-violet upper cloud mass
      ctx.fillStyle = pal.cloudDark;
      ctx.globalAlpha = alpha * 0.88;
      ctx.beginPath();
      ctx.ellipse(cx, cy - rh * 0.06, rw * 0.92, rh * 0.58, 0, 0, Math.PI * 2);
      ctx.ellipse(cx - rw * 0.44, cy + rh * 0.06, rw * 0.54, rh * 0.42, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + rw * 0.46, cy + rh * 0.08, rw * 0.50, rh * 0.40, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    };

    // High sunlit cirrus wisps
    ctx.save();
    for (let c = 0; c < 4; c++) {
      const cy = horizonY * (0.22 + c * 0.09);
      const cx = w * (0.14 + c * 0.23 + (rand(c + 50) - 0.5) * 0.08);
      const cw = w * (0.14 + rand(c + 60) * 0.10);
      const cg = ctx.createLinearGradient(cx - cw, cy, cx + cw, cy);
      cg.addColorStop(0, `rgba(${pal.glowRgb}, 0)`);
      cg.addColorStop(0.5, `rgba(${pal.glowRgb}, 0.24)`);
      cg.addColorStop(1, `rgba(${pal.glowRgb}, 0)`);
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw, 2.5 + c * 0.7, -0.04, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Lower backlit stratocumulus banks
    if (biome !== 'desert') {
      drawCloudDeck(w * 0.16, horizonY * 0.60, w * 0.17, 9, 0.76);
      drawCloudDeck(w * 0.74, horizonY * 0.54, w * 0.19, 10, 0.72);
      drawCloudDeck(w * 0.55, horizonY * 0.74, w * 0.14, 6.5, 0.62);
    }
    ctx.restore();

    // 6. Biome-Specific Photorealistic Landscape, Mountains & Specular Water / Lava / Cloud-Sea Reflections
    const drawRidge = (baseY, amp, freq, phase, fillCol, rimCol = null) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 4) {
        const nx = x / w;
        const valleyDip = 1.0 - 0.62 * Math.exp(-Math.pow((nx - 0.42) / 0.20, 2));
        const n1 = Math.sin(nx * freq + phase) * 0.5 + 0.5;
        const n2 = Math.sin(nx * freq * 2.35 + phase * 1.9) * 0.5 + 0.5;
        const n3 = Math.abs(Math.sin(nx * freq * 5.1 + phase * 0.7));
        const elev = (n1 * 0.50 + n2 * 0.32 + n3 * 0.18) * amp * valleyDip;
        ctx.lineTo(x, baseY - elev);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = fillCol;
      ctx.fill();
      if (rimCol) {
        ctx.strokeStyle = rimCol;
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
    };

    if (biome === 'ocean') {
      // Atmospheric-perspective distant misty mountain range + closer coastal peaks
      drawRidge(horizonY + 1, 20, 7.5, seed * 0.11, isCoolM ? 'rgba(64, 28, 38, 0.72)' : 'rgba(42, 52, 76, 0.72)');
      drawRidge(horizonY + 2, 13, 12.0, seed * 0.27 + 2.1, 'rgba(13, 19, 32, 0.92)', `rgba(${pal.glowRgb}, 0.22)`);

      // Liquid Ocean Bay reflecting the sunset sky
      const waterGrad = ctx.createLinearGradient(0, horizonY, 0, h);
      waterGrad.addColorStop(0.0, pal.low);
      waterGrad.addColorStop(0.32, '#132036');
      waterGrad.addColorStop(1.0, '#050912');
      ctx.fillStyle = waterGrad;
      ctx.fillRect(0, horizonY, w, h - horizonY);

      // Broad glowing sunset reflection pool under rising star
      const pool = ctx.createRadialGradient(starCx, horizonY + 4, 2, starCx, horizonY + 16, w * 0.36);
      pool.addColorStop(0, `rgba(${pal.glowRgb}, 0.58)`);
      pool.addColorStop(0.5, `rgba(${pal.glowRgb}, 0.18)`);
      pool.addColorStop(1, `rgba(${pal.glowRgb}, 0)`);
      ctx.fillStyle = pool;
      ctx.fillRect(0, horizonY, w, h - horizonY);

      // Shimmering broken horizontal specular sun-glitter ripples across water!
      for (let i = 0; i < 46; i++) {
        const t = i / 46;
        const y = horizonY + 2 + Math.pow(t, 1.55) * (h - horizonY - 26);
        const spread = starPxR * (0.65 + t * 2.1);
        const segW = (1.0 - t * 0.4) * (10 + rand(i + 400) * 26);
        const xOff = (rand(i + 500) - 0.5) * spread * 1.4;
        const alpha = (0.78 - t * 0.45) * (0.6 + 0.4 * rand(i + 600));
        ctx.fillStyle = t < 0.25 ? `rgba(255, 250, 235, ${alpha.toFixed(2)})` : `rgba(${pal.glowRgb}, ${alpha.toFixed(2)})`;
        ctx.fillRect(starCx + xOff - segW * 0.5, y, segW, 1 + t * 1.1);
      }

      // Dark foreground rocky headlands framing left & right edges
      ctx.fillStyle = '#060910';
      ctx.beginPath();
      ctx.moveTo(0, h); ctx.lineTo(0, horizonY + 8);
      ctx.lineTo(w * 0.14, horizonY + 14); ctx.lineTo(w * 0.22, horizonY + 24);
      ctx.lineTo(w * 0.08, h); ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(w, h); ctx.lineTo(w, horizonY + 5);
      ctx.lineTo(w * 0.82, horizonY + 12); ctx.lineTo(w * 0.74, horizonY + 22);
      ctx.lineTo(w * 0.90, h); ctx.closePath(); ctx.fill();
    } else if (biome === 'lava') {
      // Jagged volcanic caldera peaks
      drawRidge(horizonY + 2, 24, 9.5, seed * 0.19, '#1A0B0D', 'rgba(251, 146, 60, 0.35)');
      // Cooling dark basalt plain + glowing magma rivers
      const groundGrad = ctx.createLinearGradient(0, horizonY, 0, h);
      groundGrad.addColorStop(0, '#2B100D');
      groundGrad.addColorStop(1, '#090507');
      ctx.fillStyle = groundGrad;
      ctx.fillRect(0, horizonY, w, h - horizonY);
      // Glowing molten lava river winding in perspective toward viewer
      ctx.save();
      ctx.strokeStyle = 'rgba(251, 146, 60, 0.90)';
      ctx.shadowColor = '#EA580C';
      ctx.shadowBlur = 10;
      for (let r = 0; r < 3; r++) {
        ctx.lineWidth = 1.4 + r * 0.9;
        ctx.beginPath();
        ctx.moveTo(starCx + (r - 1) * 18, horizonY + 2);
        ctx.bezierCurveTo(
          starCx + (r - 1) * 44, horizonY + (h - horizonY) * 0.35,
          starCx - (r - 1) * 32, horizonY + (h - horizonY) * 0.65,
          starCx + (r - 1) * 68, h - 20
        );
        ctx.stroke();
      }
      ctx.restore();
    } else if (biome === 'ice') {
      // Translucent jagged glacial ridges
      drawRidge(horizonY + 1, 22, 11.0, seed * 0.21, 'rgba(30, 58, 95, 0.85)', 'rgba(186, 230, 253, 0.52)');
      // Mirror-like frozen ice plain with pale specular glare
      const iceGrad = ctx.createLinearGradient(0, horizonY, 0, h);
      iceGrad.addColorStop(0, '#335377');
      iceGrad.addColorStop(0.45, '#172940');
      iceGrad.addColorStop(1, '#08101C');
      ctx.fillStyle = iceGrad;
      ctx.fillRect(0, horizonY, w, h - horizonY);
      const glare = ctx.createRadialGradient(starCx, horizonY + 4, 2, starCx, horizonY + 18, w * 0.38);
      glare.addColorStop(0, 'rgba(224, 242, 254, 0.55)');
      glare.addColorStop(1, 'rgba(186, 230, 253, 0)');
      ctx.fillStyle = glare;
      ctx.fillRect(0, horizonY, w, h - horizonY);
      // Crystalline ice fracture lines
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.22)';
      ctx.lineWidth = 0.8;
      for (let k = 0; k < 6; k++) {
        const y0 = horizonY + 6 + k * 7;
        ctx.beginPath();
        ctx.moveTo(w * (0.1 + k * 0.11), y0);
        ctx.lineTo(w * (0.28 + k * 0.12), y0 + 5);
        ctx.stroke();
      }
    } else if (biome === 'cloudsea') {
      // Aerial sunset above an endless sculpted sea of billowing Sub-Neptune cloud-tops!
      const deckGrad = ctx.createLinearGradient(0, horizonY - 4, 0, h);
      deckGrad.addColorStop(0, pal.low);
      deckGrad.addColorStop(0.5, '#162033');
      deckGrad.addColorStop(1, '#070B14');
      ctx.fillStyle = deckGrad;
      ctx.fillRect(0, horizonY, w, h - horizonY);

      for (let layer = 0; layer < 4; layer++) {
        const ly = horizonY + 3 + layer * ((h - horizonY - 18) / 4);
        const count = 8 - layer;
        for (let i = 0; i < count; i++) {
          const cx = ((i + 0.4 + (layer % 2) * 0.3) / count) * w;
          const rw = (w / count) * (0.95 + rand(i + layer * 17) * 0.35);
          const rh = 7 + layer * 3.5;
          const distSun = Math.abs(cx - starCx) / w;
          const litAlpha = clamp(0.75 - distSun * 0.85, 0.18, 0.78);
          ctx.fillStyle = `rgba(${pal.glowRgb}, ${(litAlpha * (1 - layer * 0.16)).toFixed(2)})`;
          ctx.beginPath(); ctx.ellipse(cx, ly - 1.5, rw * 0.65, rh * 0.75, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = layer < 2 ? 'rgba(24, 34, 54, 0.88)' : 'rgba(10, 15, 25, 0.94)';
          ctx.beginPath(); ctx.ellipse(cx, ly + 1.5, rw * 0.66, rh * 0.82, 0, 0, Math.PI * 2); ctx.fill();
        }
      }
    } else {
      // Warm Arid Rocky Super-Earth: dusty mesas & horizon basalt flats
      drawRidge(horizonY + 1, 18, 6.2, seed * 0.15, 'rgba(92, 46, 30, 0.80)', `rgba(${pal.glowRgb}, 0.30)`);
      drawRidge(horizonY + 5, 11, 10.5, seed * 0.33, '#1B0F0C');
      const sandGrad = ctx.createLinearGradient(0, horizonY + 4, 0, h);
      sandGrad.addColorStop(0, '#321B14');
      sandGrad.addColorStop(1, '#0C0808');
      ctx.fillStyle = sandGrad;
      ctx.fillRect(0, horizonY + 4, w, h - horizonY);
    }

    // Horizon atmospheric mist ribbon blending sky & ground smoothly
    const mist = ctx.createLinearGradient(0, horizonY - 8, 0, horizonY + 10);
    mist.addColorStop(0, `rgba(${pal.glowRgb}, 0)`);
    mist.addColorStop(0.5, `rgba(${pal.glowRgb}, 0.24)`);
    mist.addColorStop(1, `rgba(${pal.glowRgb}, 0)`);
    ctx.fillStyle = mist;
    ctx.fillRect(0, horizonY - 8, w, 18);

    // 7. Crisp Dashed Earth's Sun (0.53°) Angular Comparison Reticle in open upper-right sky
    const sunRefX = clamp(Math.max(starCx + starPxR + 36, w * 0.82), w * 0.68, w - 42);
    const sunRefY = clamp(horizonY * 0.34, 24, horizonY - 26);
    ctx.save();
    ctx.setLineDash([2, 2]);
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.84)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(sunRefX, sunRefY, sunRefPxR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = 'rgba(241, 245, 249, 0.90)';
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('EARTH SUN', sunRefX, sunRefY - 9);
    ctx.fillStyle = 'rgba(203, 213, 225, 0.78)';
    ctx.fillText('0.53°', sunRefX, sunRefY + 14);
    ctx.textAlign = 'left';

    // 8. Frosted dark glass bottom telemetry caption strip (always crisp over bright reflections!)
    ctx.fillStyle = 'rgba(5, 8, 14, 0.76)';
    ctx.fillRect(0, h - 29, w, 29);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.20)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, h - 29); ctx.lineTo(w, h - 29); ctx.stroke();

    const biomeTag = biome === 'ocean' ? 'OCEAN HORIZON'
      : biome === 'lava' ? 'VOLCANIC CALDERA'
      : biome === 'ice' ? 'GLACIAL ICE PLAIN'
      : biome === 'cloudsea' ? 'UPPER CLOUD DECK'
      : 'ARID BASALT MESA';

    ctx.fillStyle = COLORS.ink;
    ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
    ctx.fillText(`APPARENT SKY SIZE: ${angDiamDeg.toFixed(2)}° (${ratioVsSun.toFixed(1)}× WIDER THAN SUN)`, 8, h - 17);
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText(
      pl
        ? `FROM P${pl.passNum} AT ${aAu.toFixed(4)} AU · ${biomeTag} · ${pl.likelyTidallyLocked ? 'PERMANENT TWILIGHT' : 'DIURNAL SUNRISE'}`
        : `FROM CONSERVATIVE HZ (${aAu.toFixed(3)} AU) · ${biomeTag}`,
      8,
      h - 6
    );
  }
}

// ============================================================================
// Fullscreen 3D Surface Sky Vista Cinema Modal (launched from Dossier ⤢)
// ============================================================================
export class SkyViewCinemaModal {
  constructor(getDossierContext, onOpenDossier) {
    this.getDossierContext = getDossierContext;
    this.onOpenDossier = onOpenDossier;

    // Fullscreen Cinema Modal
    this.modalEl = document.getElementById('modal-skyview-cinema');
    this.backdropEl = document.getElementById('skyview-cinema-backdrop');
    this.btnClose = document.getElementById('btn-close-skyview-cinema');
    this.btnOpenDossier = document.getElementById('btn-skyview-open-dossier');
    this.btnExpandFromDossier = document.getElementById('btn-expand-hzd-skyview');
    this.titleEl = document.getElementById('skyview-cinema-title');
    this.subEl = document.getElementById('skyview-cinema-sub');
    this.passesEl = document.getElementById('skyview-cinema-passes');
    this.priorsEl = document.getElementById('skyview-cinema-priors');
    this.stageEl = document.getElementById('skyview-cinema-stage');
    this.glCanvas = document.getElementById('canvas-skyview-cinema-gl');
    this.hudCanvas = document.getElementById('canvas-skyview-cinema-hud');
    this.metricsEl = document.getElementById('skyview-cinema-metrics');

    this.cinemaRenderer = null;
    this._viewContext = null;
    this._open = false;
    this._activePassIdx = null;
    this._activePrior = 'auto';
    this._bindEvents();
  }

  _bindEvents() {
    this.btnClose?.addEventListener('click', () => this.close());
    this.backdropEl?.addEventListener('click', () => this.close());
    this.btnOpenDossier?.addEventListener('click', () => {
      const context = { ...this._viewContext, passIdx: this._activePassIdx };
      this.close();
      this.onOpenDossier(context);
    });
    this.btnExpandFromDossier?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.open();
    });
  }

  isOpen() {
    return this._open;
  }

  open() {
    const context = this.getDossierContext();
    if (!this.modalEl || !context?.target) return;

    this._open = true;
    this._viewContext = context;
    this._activePassIdx = context.selectedPassIdx ?? null;
    this._activePrior = 'auto';
    this.modalEl.classList.remove('hidden');

    requestAnimationFrame(() => this._renderCinema());
  }

  close() {
    this._open = false;
    this.cinemaRenderer?.stop();
    this._viewContext = null;
    this.modalEl?.classList.add('hidden');
  }

  _renderCinema() {
    if (!this._open) return;
    const target = this._viewContext?.target;
    if (!target) return;

    const info = computePlanetHabitability(target, this._activePassIdx);
    const pl = info.primary;

    if (!this.cinemaRenderer && this.glCanvas) {
      this.cinemaRenderer = new WebGLSkyViewRenderer(this.glCanvas, this.hudCanvas, this.stageEl, {
        interactive: true,
        hudMode: 'cinema',
      });
    }

    const desc = this.cinemaRenderer?.describeScene(info, this._activePrior);

    if (this.titleEl) {
      const name = target.label || `TIC ${target.ticId}`;
      this.titleEl.textContent = `3D SURFACE SKY VISTA // ${name}`;
    }
    if (this.subEl && desc) {
      const hNote = desc.scaleHeightKm > 0.5 ? `H ≈ ${Math.round(desc.scaleHeightKm)} km` : 'VACUUM (H ≈ 0 km)';
      this.subEl.textContent = pl
        ? `FROM P${pl.passNum} AT ${desc.aAu.toFixed(4)} AU · ${desc.biomeTag} · ${desc.atmosLabel} (${hNote})`
        : `FROM CONSERVATIVE HABITABLE ZONE (${desc.aAu.toFixed(3)} AU) · ${desc.biomeTag} · ${desc.atmosLabel}`;
    }

    // Atmosphere forward-model prior selector pills
    if (this.priorsEl) {
      this.priorsEl.innerHTML = SKY_ATMOS_PRIORS.map((pr) => {
        const active = pr.id === this._activePrior ? 'active' : '';
        return `<button type="button" class="mini-btn ${active}" data-sky-prior="${pr.id}">${escapeHtml(pr.label)}</button>`;
      }).join('');
      this.priorsEl.querySelectorAll('button[data-sky-prior]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this._activePrior = btn.dataset.skyPrior;
          this._renderCinema();
        });
      });
    }

    // Multi-planet switcher pills (e.g., TOI-270 b / c / d)
    if (this.passesEl) {
      if (info.allWorlds.length > 1) {
        this.passesEl.classList.remove('hidden');
        this.passesEl.innerHTML = info.allWorlds.map((w) => {
          const active = pl && w.idx === pl.idx ? 'active' : '';
          return `<button type="button" class="mini-btn ${active}" data-cinema-pass="${w.idx}">P${w.passNum} (${fmtNum(w.periodDays, 1, 'd')})</button>`;
        }).join('');
        this.passesEl.querySelectorAll('button[data-cinema-pass]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this._activePassIdx = Number(btn.dataset.cinemaPass);
            this._activePrior = 'auto';
            this._renderCinema();
          });
        });
      } else {
        this.passesEl.classList.add('hidden');
        this.passesEl.innerHTML = '';
      }
    }

    if (this.cinemaRenderer?.ready) {
      this.cinemaRenderer.setScene(info, this._activePrior);
    }

    // Compact 5-column physics telemetry footer strip beneath the 3D vista
    if (this.metricsEl && desc) {
      const teqStr = pl?.teq != null ? `${Math.round(pl.teq)} K (${Math.round(pl.teq - 273.15)}°C)` : '—';
      const rpStr = pl?.rp != null ? `${pl.rp.toFixed(2)} R⊕` : 'HZ MODEL';
      const hStr = desc.scaleHeightKm > 0.5 ? `H ≈ ${Math.round(desc.scaleHeightKm)} km` : 'VACUUM';
      const ringNote = desc.ringType === 'icy' ? ' · ICY RING'
        : desc.ringType === 'silicate' ? ' · DUST RING'
        : '';
      this.metricsEl.innerHTML = `
        <div class="svc-metric">
          <span class="svc-k">APPARENT STAR SIZE</span>
          <span class="svc-v cyan">${desc.angDiamDeg.toFixed(2)}° <small>(${desc.ratioVsSun.toFixed(1)}× SUN)</small></span>
        </div>
        <div class="svc-metric">
          <span class="svc-k">ATMOSPHERE · SCALE H</span>
          <span class="svc-v">${escapeHtml(desc.atmosLabel)} <small>· ${hStr}</small></span>
        </div>
        <div class="svc-metric">
          <span class="svc-k">RETENTION · SHORELINE</span>
          <span class="svc-v">${escapeHtml(desc.retentionTag)} <small>· v_esc ${desc.vEscKms.toFixed(1)} km/s</small></span>
        </div>
        <div class="svc-metric">
          <span class="svc-k">EQUILIBRIUM TEMP</span>
          <span class="svc-v amber">${escapeHtml(teqStr)}</span>
        </div>
        <div class="svc-metric">
          <span class="svc-k">WORLD ARCHETYPE</span>
          <span class="svc-v">${escapeHtml(desc.biomeTag)}${ringNote} <small>· ${escapeHtml(rpStr)}</small></span>
        </div>
      `;
    }
  }
}
