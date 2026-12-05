// ============================================================================
// Exoplanet.md — Interactive World & Habitable Zone Story Dossier Modal
// Renders:
//   1. True-to-Scale World Comparison Canvas (Planet vs Earth / Mars / Neptune + Star vs Sun)
//   2. Dual-Scale Habitable Zone Orbit Comparison (This System vs Our Solar System)
//   3. Surface Climate / Liquid-Water Window / Tidal Locking / Flare Environment / Human Story
//   4. Honest 4-Stage NASA Confirmation Roadmap (Photometry != Confirmation)
// ============================================================================

import { computeStarTelemetry } from './astro-calc.js';
import { COLORS, clamp, escapeHtml, fmtNum, getBestPass, safeNum, setupHiDPICanvas, starColorFromTeff } from './constants.js';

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

    const likelyTidallyLocked = periodDays !== null && (periodDays < 35 && mStar < 0.75);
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
  const primary = enrichPass(pass, 0) || allWorlds[0] || null;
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
  constructor(getContext) {
    this.getContext = getContext;
    this.modalEl = document.getElementById('modal-hz-dossier');
    this.backdropEl = document.getElementById('hz-dossier-backdrop');
    this.btnClose = document.getElementById('btn-close-hz-dossier');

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

    this._open = false;
    this._overrideCtx = null;
    this._activePassIdx = null;
    this._bindEvents();
  }

  _bindEvents() {
    this.btnClose?.addEventListener('click', () => this.close());
    this.backdropEl?.addEventListener('click', () => this.close());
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
    this.modalEl?.classList.add('hidden');
  }

  render() {
    const baseCtx = this.getContext ? this.getContext() : {};
    const target = this._overrideCtx?.target || baseCtx?.target;
    if (!target) return;

    const passIdx = this._activePassIdx !== null ? this._activePassIdx : baseCtx.selectedPassIdx;
    const info = computePlanetHabitability(target, passIdx);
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
    this._drawSurfaceSkyView(info);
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

    const steps = [
      { done: screenPass, label: '01. TESS 8-Gate Screening', note: screenPass ? `Passed (${st})` : `Current status: ${st}` },
      { done: holdoutPass, label: '02. Fit-Blind Holdout & 11×11 TPF', note: deepDone ? (holdoutPass ? 'Holdout & pixel centroid verified' : 'Deep-vet reviewed / holdout pending or failed') : 'Needs multi-sector blind holdout + TPF diff' },
      { done: false, label: '03. Radial Velocity Mass (Ground)', note: 'Required to separate rocky planet from puffy sub-Neptune or low-mass binary' },
      { done: false, label: '04. JWST Transmission Spectroscopy', note: 'Required to detect atmosphere, H₂O / CO₂ / CH₄, and true surface habitability' },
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

  // Visual 1: True-to-Scale World Comparison (Mars · Earth · This World · Neptune) + Host Star vs Sun
  _drawScaleComparison(info) {
    const res = setupHiDPICanvas(this.scaleCanvas);
    if (!res) return;
    const { ctx, w, h } = res;

    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    // Subtle engineering grid
    ctx.strokeStyle = 'rgba(30, 39, 54, 0.5)';
    ctx.lineWidth = 0.75;
    for (let x = 24; x < w; x += 28) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let y = 24; y < h; y += 28) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }

    const planet = info.primary;
    const rp = clamp(planet?.rp || 1.2, 0.35, 8.0);
    const maxR = Math.max(3.88, rp);
    const pxPerRe = Math.min((h * 0.27) / maxR, 26);

    const drawSphere = (cx, cy, rPx, cLight, cMid, cDark, ring = false) => {
      const grad = ctx.createRadialGradient(cx - rPx * 0.32, cy - rPx * 0.28, rPx * 0.08, cx, cy, rPx);
      grad.addColorStop(0, cLight);
      grad.addColorStop(0.55, cMid);
      grad.addColorStop(1, cDark);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(3, rPx), 0, Math.PI * 2);
      ctx.fill();
      if (ring) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(3, rPx) + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
    };

    const baseY = h * 0.62;
    const teq = planet?.teq ?? 450;
    const worldCols = teq < 220
      ? ['#E0F2FE', '#60A5FA', '#1E3A5F']
      : teq <= 345
        ? ['#A7F3D0', '#10B981', '#064E3B']
        : teq <= 640
          ? ['#FDE68A', '#D97706', '#451A03']
          : ['#FCA5A5', '#DC2626', '#450A0A'];

    const bodies = [
      { name: 'MARS', r: 0.53, x: w * 0.14, cols: ['#FDBA74', '#C2410C', '#431407'], highlight: false },
      { name: 'EARTH', r: 1.00, x: w * 0.34, cols: ['#93C5FD', '#2563EB', '#172554'], highlight: false },
      { name: planet ? `P${planet.passNum} (${rp.toFixed(2)} R⊕)` : '1 R⊕ REF', r: rp, x: w * 0.58, cols: worldCols, highlight: true },
      { name: 'NEPTUNE', r: 3.88, x: w * 0.84, cols: ['#7DD3FC', '#0284C7', '#0C4A6E'], highlight: false },
    ];

    // Baseline ruler
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath();
    ctx.moveTo(14, baseY);
    ctx.lineTo(w - 14, baseY);
    ctx.stroke();

    for (const b of bodies) {
      const rPx = Math.max(4, b.r * pxPerRe);
      const cy = baseY - rPx;
      drawSphere(b.x, cy, rPx, b.cols[0], b.cols[1], b.cols[2], b.highlight);

      ctx.fillStyle = b.highlight ? COLORS.ink : COLORS.muted;
      ctx.font = `${b.highlight ? 'bold ' : ''}8.5px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(b.name, b.x, baseY + 14);
      ctx.fillStyle = COLORS.dim;
      ctx.font = '7.5px "JetBrains Mono", monospace';
      ctx.fillText(`${b.r.toFixed(2)} R⊕`, b.x, baseY + 25);
    }
    ctx.textAlign = 'left';

    // Top-left Star vs Sun mini-scale badge
    const sCol = starColorFromTeff(info.teff);
    const sunR = 14;
    const hostR = clamp(sunR * info.radiusRsun, 3, 22);
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.35)';
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.arc(28, 26, sunR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = sCol.hex;
    ctx.beginPath();
    ctx.arc(28, 26, hostR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = COLORS.inkSec;
    ctx.font = '8px "JetBrains Mono", monospace';
    ctx.fillText(`HOST STAR ${info.radiusRsun.toFixed(2)} R☉ vs SUN (DASHED)`, 50, 23);
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(`${Math.round(info.teff)} K · ${sCol.label} · L★ ${info.lum < 0.01 ? info.lum.toExponential(1) : info.lum.toFixed(3)} L☉`, 50, 34);
  }

  // Visual 2: Dual-Scale Habitable Zone Comparison (Our Solar System vs This Star System aligned by S_eff!)
  _drawOrbitComparison(info) {
    const res = setupHiDPICanvas(this.orbitsCanvas);
    if (!res) return;
    const { ctx, w, h } = res;

    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    // Map log10(S_eff) across X axis: Left = Hot (100 S_earth), Right = Cold (0.05 S_earth)
    const padL = 78;
    const padR = 18;
    const plotW = Math.max(40, w - padL - padR);
    const logMax = Math.log10(150);
    const logMin = Math.log10(0.06);
    const sToX = (seff) => {
      const lv = Math.log10(clamp(seff, 0.06, 150));
      return padL + ((logMax - lv) / (logMax - logMin)) * plotW;
    };

    // Shaded Optimistic & Conservative Habitable Zone vertical bands (identical in S_eff for both systems!)
    const optL = sToX(1.65);
    const optR = sToX(0.18);
    const conL = sToX(1.05);
    const conR = sToX(0.25);

    ctx.fillStyle = 'rgba(34, 197, 94, 0.08)';
    ctx.fillRect(optL, 18, optR - optL, h - 38);
    ctx.fillStyle = 'rgba(34, 197, 94, 0.16)';
    ctx.fillRect(conL, 18, conR - conL, h - 38);
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.55)';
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

    // Row 1: OUR SOLAR SYSTEM
    const ySolar = h * 0.36;
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath(); ctx.moveTo(padL, ySolar); ctx.lineTo(w - padR, ySolar); ctx.stroke();
    ctx.fillStyle = COLORS.muted;
    ctx.font = 'bold 8px "JetBrains Mono", monospace';
    ctx.fillText('SOLAR SYS', 8, ySolar + 3);

    const solarBodies = [
      { name: 'MERC', seff: 6.67, col: '#94A3B8', r: 3 },
      { name: 'VENUS', seff: 1.91, col: '#F59E0B', r: 4.5 },
      { name: 'EARTH', seff: 1.00, col: '#38BDF8', r: 5 },
      { name: 'MARS', seff: 0.43, col: '#EF4444', r: 3.5 },
    ];
    for (const sb of solarBodies) {
      const x = sToX(sb.seff);
      ctx.fillStyle = sb.col;
      ctx.beginPath();
      ctx.arc(x, ySolar, sb.r, 0, Math.PI * 2);
      ctx.fill();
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
    ctx.fillStyle = COLORS.ink;
    ctx.font = 'bold 8px "JetBrains Mono", monospace';
    ctx.fillText(info.astro.starName.slice(0, 10), 8, yStar + 3);

    for (const pl of info.allWorlds.slice(0, 3)) {
      if (pl.seff === null) continue;
      const x = sToX(pl.seff);
      const col = pl.inConservativeHz ? COLORS.green : pl.inOptimisticHz ? COLORS.cyan : COLORS.amber;
      const r = clamp(3.5 + (pl.rp || 1.2) * 1.1, 4, 8);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, yStar, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = col;
      ctx.font = 'bold 7.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`P${pl.passNum} (${pl.periodDays.toFixed(1)}d)`, x, yStar - r - 4);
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

  // Visual 3: Surface Sky View — Apparent Angular Star Size vs Earth's Sun (0.53°) over horizon!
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

    const horizonY = h * 0.74;
    // Atmospheric sky gradient tinted by host star Teff & equilibrium temp
    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0, '#050810');
    skyGrad.addColorStop(0.58, info.teff < 3900 ? '#1C1116' : '#0E1726');
    skyGrad.addColorStop(1, info.teff < 3900 ? '#42201C' : '#24344D');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, horizonY);

    // Subtle background stars in upper sky
    for (let i = 0; i < 28; i++) {
      const sx = ((i * 73.1) % 1) * w;
      const sy = ((i * 37.7) % 1) * (horizonY * 0.65);
      ctx.fillStyle = 'rgba(241, 245, 249, 0.35)';
      ctx.fillRect(sx, sy, 1, 1);
    }

    // Apparent host star rising over horizon (scaled cleanly relative to Earth's 0.53° Sun)
    const sunRefPxR = 5.5;
    const starPxR = clamp(sunRefPxR * Math.pow(ratioVsSun, 0.68), 6, h * 0.34);
    const starCx = w * 0.44;
    const starCy = horizonY - starPxR * 0.68;

    const halo = ctx.createRadialGradient(starCx, starCy, starPxR * 0.3, starCx, starCy, starPxR * 2.3);
    halo.addColorStop(0, sCol.hex);
    halo.addColorStop(0.45, info.teff < 3900 ? 'rgba(245, 110, 56, 0.28)' : 'rgba(255, 224, 150, 0.26)');
    halo.addColorStop(1, 'rgba(5, 8, 16, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(starCx, starCy, starPxR * 2.3, 0, Math.PI * 2);
    ctx.fill();

    const diskGrad = ctx.createRadialGradient(starCx, starCy, starPxR * 0.1, starCx, starCy, starPxR);
    diskGrad.addColorStop(0, '#FFF8EB');
    diskGrad.addColorStop(0.65, sCol.hex);
    diskGrad.addColorStop(1, '#7C2D12');
    ctx.fillStyle = diskGrad;
    ctx.beginPath();
    ctx.arc(starCx, starCy, starPxR, 0, Math.PI * 2);
    ctx.fill();

    // Dashed Earth's Sun (0.53°) reference circle right beside it!
    const sunRefX = clamp(starCx + starPxR + 28, w * 0.62, w - 58);
    const sunRefY = horizonY - 26;
    ctx.save();
    ctx.setLineDash([2, 2]);
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.78)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(sunRefX, sunRefY, sunRefPxR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = COLORS.inkSec;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('EARTH SUN', sunRefX, sunRefY - 10);
    ctx.fillStyle = COLORS.muted;
    ctx.fillText('0.53°', sunRefX, sunRefY + 15);
    ctx.textAlign = 'left';

    // Minimalist planetary horizon ridge
    ctx.fillStyle = '#070A0F';
    ctx.fillRect(0, horizonY, w, h - horizonY);
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(w, horizonY);
    ctx.stroke();

    // Crisp angular size readout
    ctx.fillStyle = COLORS.ink;
    ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
    ctx.fillText(`APPARENT SKY SIZE: ${angDiamDeg.toFixed(2)}° (${ratioVsSun.toFixed(1)}× WIDER THAN SUN)`, 8, h - 18);
    ctx.fillStyle = COLORS.muted;
    ctx.font = '7.5px "JetBrains Mono", monospace';
    ctx.fillText(pl ? `FROM P${pl.passNum} AT ${aAu.toFixed(4)} AU · ${pl.likelyTidallyLocked ? 'PERMANENT TWILIGHT HORIZON' : 'DIURNAL SUNRISE'}` : `FROM CONSERVATIVE HZ (${aAu.toFixed(3)} AU)`, 8, h - 6);
  }
}
