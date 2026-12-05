// ============================================================================
// Exoplanet.md — Optional 80s Nostromo / Voyager Web Audio Telemetry Synth
// Pure Web Audio API (zero audio files). Strictly OFF by default.
// ============================================================================

export class TelemetrySfx {
  constructor() {
    this.enabled = false;
    this.ctx = null;
    this.btn = document.getElementById('btn-sfx-toggle');

    this.btn?.addEventListener('click', () => this.toggle());
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) {
      this._ensureContext();
      this.playAcquire();
    }
    if (this.btn) {
      this.btn.textContent = this.enabled ? 'SFX ON' : 'SFX';
      this.btn.classList.toggle('active', this.enabled);
    }
  }

  _ensureContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    } catch (_) {
      this.ctx = null;
    }
    return this.ctx;
  }

  _tone(freq, startOffset, dur, gainPeak = 0.028, type = 'triangle') {
    if (!this.enabled) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime + startOffset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(gainPeak, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.01);
    } catch (_) {}
  }

  // Dual-tone 80s data chirp on NEW STAR SYSTEM ACQUIRED
  playAcquire() {
    this._tone(880, 0.0, 0.065, 0.025, 'triangle');
    this._tone(1318.5, 0.06, 0.085, 0.022, 'triangle');
  }

  // Ultra-subtle radar tick on pipeline stage advance
  playTick() {
    this._tone(1680, 0.0, 0.018, 0.010, 'sine');
  }

  // Rising harmonic triad on CANDIDATE / PROMISING lock
  playCandidate() {
    this._tone(523.25, 0.0, 0.11, 0.026, 'triangle');
    this._tone(659.25, 0.08, 0.12, 0.026, 'triangle');
    this._tone(783.99, 0.16, 0.18, 0.028, 'triangle');
  }

  // Low muted buzz on VETO / FALSE POSITIVE
  playVeto() {
    this._tone(180, 0.0, 0.09, 0.028, 'sawtooth');
    this._tone(132, 0.08, 0.14, 0.024, 'sawtooth');
  }

  // Double amber caution pulse
  playCaution() {
    this._tone(440, 0.0, 0.06, 0.022, 'square');
    this._tone(440, 0.09, 0.06, 0.022, 'square');
  }
}
