// ============================================================================
// Exoplanet.md — Public Mission Overview / Briefing View ([◈] BRIEFING)
// Pure Standalone Exoplanet.md Hardware-Console Overview + Live Hero Transit
// ============================================================================

import { COLORS, clamp, setupHiDPICanvas } from '../constants.js';

export class BriefingView {
  constructor(dataStore, callbacks = {}) {
    this.store = dataStore;
    this.onNavigate = callbacks.onNavigate || (() => {});
    this.onJumpMission = callbacks.onJumpMission || (() => {});

    this.heroCanvas = document.getElementById('canvas-briefing-hero');
    this.statsEl = document.getElementById('briefing-stats-strip');
    this.simTime = 0;
    this.wave = new Float32Array(120);
    this.waveIdx = 0;
    this._statsId = 0;

    this._bindEvents();
  }

  _bindEvents() {
    document.getElementById('btn-brief-launch-console')?.addEventListener('click', () => this.onNavigate('console'));
    document.getElementById('btn-brief-view-fleet')?.addEventListener('click', () => this.onNavigate('fleet'));

    document.querySelectorAll('.showcase-card[data-showcase-run]').forEach((card) => {
      card.addEventListener('click', () => {
        if (!this.store.isLocalMode()) this.onJumpMission(card.dataset.showcaseRun, card.dataset.showcaseTic || '');
      });
    });
  }

  updateStats({ refreshLive = true } = {}) {
    if (!this.statsEl) return;
    const statsId = ++this._statsId;
    const isLocal = this.store.isLocalMode();
    const m = this.store.manifest;
    if (isLocal && !m) {
      this.statsEl.textContent = 'Local archive unavailable.';
      return;
    }
    const runs = m?.totalRuns ?? m?.runs?.length ?? 0;
    const targets = m?.totalTargets ?? 0;
    let candCnt = 0;
    let promCnt = 0;
    for (const r of (m?.runs || [])) {
      candCnt += Number(r.counts?.CANDIDATE || 0);
      promCnt += Number(r.counts?.PROMISING || 0);
    }
    const renderStrip = (liveSubs = null) => {
      const subsLabel = liveSubs !== null ? `${liveSubs} LIVE` : `${runs}`;
      this.statsEl.innerHTML = `
        <div class="bstat"><span class="bstat-num" style="color:${COLORS.green}">${candCnt} CAND · ${promCnt} PROM</span><span class="bstat-lbl">VETTED SIGNALS (UNCONFIRMED)</span></div>
        <div class="bstat"><span class="bstat-num" style="color:${COLORS.cyan}">${targets}</span><span class="bstat-lbl">REAL NASA TESS STARS</span></div>
        <div class="bstat"><span class="bstat-num" style="color:${COLORS.amber}">${subsLabel}</span><span class="bstat-lbl">${liveSubs !== null ? 'MOTIVE SUBMISSIONS' : isLocal ? 'LOCAL RUNS' : 'ARCHIVED RUNS'}</span></div>
        <div class="bstat"><span class="bstat-num" style="color:${COLORS.ink}">8-GATE</span><span class="bstat-lbl">AUTOMATED VETTING</span></div>`;
    };
    renderStrip(null);
    if (isLocal || !refreshLive) return;

    // Non-blocking live Motive API count refresh so Briefing never looks stale between static packs
    const isLocalHost = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
    const url = isLocalHost ? '/api/motive-fleet' : '/api/public/projects/exoplanet-hunting/research-brief';
    fetch(url, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const subs = d?.totalSubmissions ?? d?.brief?.totalSubmissions ?? null;
        if (statsId === this._statsId && !this.store.isLocalMode() && typeof subs === 'number' && subs > 0) renderStrip(subs);
      })
      .catch(() => {});
  }

  renderFrame(dtMs = 16) {
    this.simTime += dtMs / 1000;
    const res = setupHiDPICanvas(this.heroCanvas);
    if (!res) return;
    const { ctx, w, h } = res;

    ctx.fillStyle = COLORS.obsidian;
    ctx.fillRect(0, 0, w, h);

    const waveH = 44;
    const cx = w * 0.5;
    const cy = (h - waveH) * 0.52;
    const starR = clamp(Math.min(w, h - waveH) * 0.28, 26, 68);

    // Subtle polar grid
    ctx.strokeStyle = 'rgba(27, 38, 56, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, 6); ctx.lineTo(cx, h - waveH - 6);
    ctx.moveTo(10, cy); ctx.lineTo(w - 10, cy);
    ctx.stroke();

    // 1.0 R_sun comparison ring
    ctx.save();
    ctx.setLineDash([2, 4]);
    ctx.strokeStyle = 'rgba(122, 140, 168, 0.35)';
    ctx.beginPath();
    ctx.arc(cx, cy, starR * 1.48, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Coronal glow + M3V star disk
    const halo = ctx.createRadialGradient(cx, cy, starR * 0.6, cx, cy, starR * 1.55);
    halo.addColorStop(0, 'rgba(255, 118, 56, 0.38)');
    halo.addColorStop(1, 'rgba(5, 7, 10, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, starR * 1.55, 0, Math.PI * 2);
    ctx.fill();

    const sGrad = ctx.createRadialGradient(cx - starR * 0.22, cy - starR * 0.2, starR * 0.08, cx, cy, starR);
    sGrad.addColorStop(0, '#FFD4A3');
    sGrad.addColorStop(0.45, '#FF7438');
    sGrad.addColorStop(0.88, '#A92814');
    sGrad.addColorStop(1, '#4A1008');
    ctx.fillStyle = sGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, starR, 0, Math.PI * 2);
    ctx.fill();

    // Orbiting multi-planet tracks (TOI-270 inspired)
    const orbits = [
      { a: starR * 1.85, b: starR * 0.32, spd: 1.45, rad: 4.5, col: COLORS.green, phase: 0.4, mag: 0.55 },
      { a: starR * 2.45, b: starR * 0.44, spd: 0.92, rad: 6.2, col: COLORS.cyan, phase: 2.3, mag: 0.85 },
    ];
    let dip = 0;

    for (const o of orbits) {
      ctx.strokeStyle = o.col === COLORS.green ? 'rgba(0, 255, 157, 0.35)' : 'rgba(0, 216, 255, 0.32)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.min(w * 0.45, o.a), o.b, 0, 0, Math.PI * 2);
      ctx.stroke();

      const th = this.simTime * o.spd + o.phase;
      const px = cx + Math.cos(th) * Math.min(w * 0.45, o.a);
      const py = cy + Math.sin(th) * o.b;
      const inFront = Math.sin(th) > 0;

      if (inFront || Math.hypot(px - cx, py - cy) > starR) {
        ctx.fillStyle = inFront ? '#040609' : '#182436';
        ctx.strokeStyle = o.col;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(px, py, o.rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      if (inFront && Math.abs(px - cx) < starR * 0.95) {
        const xn = Math.abs(px - cx) / (starR * 0.95);
        dip -= o.mag * clamp((1 - xn) * 4.5, 0, 1);
      }
    }

    this.wave[this.waveIdx] = dip + Math.sin(this.simTime * 17) * 0.03;
    this.waveIdx = (this.waveIdx + 1) % this.wave.length;

    // Bottom live light-wave ribbon
    const y0 = h - waveH;
    ctx.fillStyle = 'rgba(5, 7, 10, 0.9)';
    ctx.fillRect(0, y0, w, waveH);
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath(); ctx.moveTo(0, y0); ctx.lineTo(w, y0); ctx.stroke();

    const baseY = y0 + 13;
    ctx.strokeStyle = COLORS.green;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < this.wave.length; i++) {
      const idx = (this.waveIdx + i) % this.wave.length;
      const x = (i / (this.wave.length - 1)) * w;
      const y = clamp(baseY - this.wave[idx] * 22, y0 + 4, h - 4);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = COLORS.muted;
    ctx.font = '8px "JetBrains Mono", monospace';
    ctx.fillText('LIVE TESS TRANSIT PHOTOMETRY SIM · M3V 3532K · 0.374 R☉', 8, y0 + 10);
  }
}
