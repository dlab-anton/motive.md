// ============================================================================
// Exoplanet.md — Stellaris / 4X Rich Contextual Hover Popover Engine
// Explains astrophysics metrics, 8-gate vetting checks, spectral types, and
// edge-case flags on hover with smooth cohesive NASA mission-control transitions.
// ============================================================================

import { clamp, escapeHtml } from './constants.js';

const KNOWLEDGE_DB = {
  // Top-bar & Star Telemetry
  'badge-ops': {
    tone: 'amber',
    eyebrow: 'EPISTEMIC INTEGRITY GUARD',
    title: 'Photometry Screening ≠ Planet Confirmation',
    body: 'TESS light curves detect periodic brightness dips, which can be caused by planets, eclipsing binaries, or starspots. Motive verifies evidence JSON structure only; true confirmation requires radial velocity mass or multi-band follow-up.',
  },
  'hud-spectral': {
    tone: 'cyan',
    eyebrow: 'STELLAR SPECTRAL CLASS',
    title: 'Host Star Type (M / K / G / F Dwarf)',
    body: 'Cool M-dwarfs (2,800–3,850 K) are 15%–60% the Sun’s radius. Because a planet blocks a larger fraction of a small star’s disk, Earth-sized planets produce 5–20× deeper transit signals around M-dwarfs than around Sun-like stars.',
  },
  'hud-teff': {
    tone: 'cyan',
    eyebrow: 'EFFECTIVE TEMPERATURE (Teff)',
    title: 'Stellar Photosphere Temperature',
    body: 'Determines both the star’s true color and how close its Habitable Zone sits. Cooler stars pull the liquid-water zone into short 5–30 day orbits that TESS can observe multiple times in a single 27-day sector.',
  },
  'hud-rad': {
    tone: 'cyan',
    eyebrow: 'STELLAR RADIUS (R★ / R☉)',
    title: 'Physical Size Relative to Our Sun',
    body: 'Transit depth scales as (R_p / R★)². Measuring R★ accurately from Gaia DR3 parallax & TIC catalogs is essential to infer the planet’s real size in Earth radii (R⊕).',
  },
  'hud-dist': {
    tone: 'cyan',
    eyebrow: 'DISTANCE (PARSECS & LIGHT-YEARS)',
    title: '1 Parsec = 3.2616 Light-Years',
    body: 'TESS focuses on nearby bright stars within ~10–300 light-years (Earth’s immediate 0.3% Milky Way backyard) so ground observatories and JWST can later measure masses and atmospheres.',
  },
  'stg-1re': {
    tone: 'green',
    eyebrow: 'EARTH-ANALOG TRANSIT DEPTH',
    title: '1 R⊕ Transit Depth (ppm)',
    body: 'How many parts-per-million of starlight a planet exactly Earth’s size would block when crossing this star. Around our Sun, Earth causes only an 84 ppm dip; around a small M4V dwarf, Earth causes a huge 1,000+ ppm dip!',
  },
  'stg-hz': {
    tone: 'green',
    eyebrow: 'CONSERVATIVE HABITABLE ZONE ORBIT',
    title: 'Liquid-Water Orbital Period Band',
    body: 'The orbital period range (in Earth days) where a planet around this star receives 0.25× to 1.05× Earth’s sunlight — the Kopparapu conservative zone where surface liquid water could persist with an Earth-like atmosphere.',
  },
  'stg-lighttime': {
    tone: 'amber',
    eyebrow: 'PHOTON TRAVEL TIME',
    title: 'Looking Back in Time',
    body: 'Because light travels at 299,792 km/s, the starlight TESS recorded left this star years or decades ago. A star 73 LY away shows us transits that physically happened in 1953.',
  },
  'stg-lum': {
    tone: 'cyan',
    eyebrow: 'LUMINOSITY & MASS (L★ / M★)',
    title: 'Stellar Energy Output & Gravity',
    body: 'Total bolometric energy radiated compared to the Sun (L☉) and mass (M☉) estimated from surface gravity log(g). Together they set orbital speeds via Kepler’s 3rd Law and planet equilibrium temperatures.',
  },
  'crowdsap': {
    tone: 'cyan',
    eyebrow: 'APERTURE CROWDING METRIC (CROWDSAP)',
    title: 'Target Flux Fraction Inside Aperture',
    body: 'Fraction of light inside the 11×11 SPOC photometric aperture belonging to the target star rather than nearby background stars. Values near 1.00 mean an uncrowded star; lower values mean transit depths may be diluted or blended.',
  },
  'phys-dur': {
    tone: 'cyan',
    eyebrow: 'PHYSICAL DURATION GUARD (T14 / T14,max)',
    title: 'Circular Orbit Transit Duration Ratio',
    body: 'Compares observed transit duration T14 against the maximum physically possible duration for a circular equatorial orbit around this star. Ratios > 1.5× strongly indicate a starspot sinusoid or grazing eclipsing binary.',
  },
  'phys-prot': {
    tone: 'amber',
    eyebrow: 'ROTATION HARMONIC GUARD (P / Prot)',
    title: 'Stellar Spin Alias Check',
    body: 'Checks whether the candidate period P matches the star’s own rotation period Prot (or 1/2, 2× harmonic). Magnetic starspots rotating across a star can mimic shallow periodic dips if not pre-whitened.',
  },

  // 8-Gate Vetting Matrix
  'gate-snr': {
    tone: 'cyan',
    eyebrow: 'VETTING GATE 01 // DETECTION SIGNIFICANCE',
    title: 'BLS SNR & Signal Detection Efficiency (SDE)',
    body: 'Requires a crisp periodic transit dip standing cleanly above white and red photometric noise (typically SNR ≥ 7.5 and SDE ≥ 7.0) across the multi-sector light curve.',
  },
  'gate-oddeven': {
    tone: 'red',
    eyebrow: 'VETTING GATE 02 // BINARY REJECTION',
    title: 'Odd vs. Even Transit Depth Test',
    body: 'Measures whether odd-numbered and even-numbered transits have identical depth (veto > 3.0σ). A true planet produces identical dips every orbit; an eclipsing binary star alternates deep primary and shallower secondary eclipses.',
  },
  'gate-secondary': {
    tone: 'red',
    eyebrow: 'VETTING GATE 03 // PHASE 0.5 CHECK',
    title: 'Secondary Eclipse Test',
    body: 'Searches halfway between transits (phase 0.5) for a hidden secondary eclipse (veto > 3.5σ). Small planets emit almost no optical light, so a visible dip at phase 0.5 indicates a self-luminous companion star.',
  },
  'gate-flatness': {
    tone: 'amber',
    eyebrow: 'VETTING GATE 04 // BASELINE SHAPE',
    title: 'Out-of-Transit (OOT) Shoulder Flatness',
    body: 'Verifies the starlight stays flat right before ingress and after egress. Sloped shoulders or V-shaped troughs reveal sinusoidal starspot modulation or contact eclipsing binaries rather than crisp U-shaped planetary transits.',
  },
  'gate-sap': {
    tone: 'cyan',
    eyebrow: 'VETTING GATE 05 // SYSTEMATIC CHECK',
    title: 'SAP vs. PDCSAP Flux Consistency',
    body: 'Confirms the transit dip exists in raw Simple Aperture Photometry (SAP) as well as cotrended PDCSAP. If a dip only appears in PDCSAP, it may be an artificial over-fitting artifact.',
  },
  'gate-centroid': {
    tone: 'red',
    eyebrow: 'VETTING GATE 06 // ASTROMETRIC LOCK',
    title: 'MOM_CENTR Photocenter Shift Test',
    body: 'Tracks whether the star’s center-of-light shifts across the TESS CCD pixels during transit (veto > 100 mpx). A significant shift proves the dip actually came from a blended background eclipsing binary nearby.',
  },
  'gate-sector': {
    tone: 'green',
    eyebrow: 'VETTING GATE 07 // MULTI-SECTOR REPEATABILITY',
    title: 'Per-Sector Transit Consistency',
    body: 'Checks that the signal appears consistently across independent TESS observation sectors rather than being driven by one corrupted sector or spacecraft momentum dump.',
  },
  'gate-dominance': {
    tone: 'amber',
    eyebrow: 'VETTING GATE 08 // SINGLE-EVENT GUARD',
    title: 'Single-Transit Dominance Check',
    body: 'Ensures the combined SNR is distributed evenly across multiple transits rather than dominated by one giant glitch, cosmic ray, or Earth-shine ramp.',
  },

  // Common Edge-Case Flags
  'flag-FAST_ROTATOR': {
    tone: 'amber',
    eyebrow: 'EDGE-CASE TELEMETRY FLAG',
    title: 'Fast Magnetic Rotator (Prot < 2.5d)',
    body: 'Lomb-Scargle detected rapid periodic brightness waves caused by starspots spinning across the star. Pipeline automatically applied 3-harmonic pre-whitening before running BLS.',
  },
  'flag-HIGH_SIGMA_VETO_LEAK': {
    tone: 'amber',
    eyebrow: 'CRITICAL VETTING CAUTION',
    title: 'High-σ Automated Veto Leak',
    body: 'Although the automated score passed raw thresholds, one or more diagnostics (secondary crest, OOT shoulder slope, or unphysical transit duration) exceeded 5σ. Requires manual deep vetting before promotion.',
  },
  'flag-ODD_EVEN_EB': {
    tone: 'red',
    eyebrow: 'FALSE POSITIVE CLASSIFICATION',
    title: 'Eclipsing Binary Star System',
    body: 'Alternating odd/even eclipse depths reveal two stars orbiting a shared center of mass rather than a planet.',
  },
  'flag-DOUBLE_LENGTH_SECTOR': {
    tone: 'cyan',
    eyebrow: 'TESS ORBIT TELEMETRY',
    title: 'Extended Double-Length TESS Sector (>35d)',
    body: 'Observed during an extended TESS sector spanning ~43 days instead of the standard 27.4 days, boosting transit count and sensitivity to longer-period planets.',
  },
  'flag-SIBLING_MASKED': {
    tone: 'cyan',
    eyebrow: 'MULTI-PLANET SIBLING HUNT',
    title: 'Known Planet Transits Masked',
    body: 'Because planetary systems frequently pack multiple coplanar worlds (like TOI-270 or TRAPPIST-1), the known TOI planet’s transits were masked out to hunt for smaller hidden sibling planets.',
  },
};

export class ContextPopoverEngine {
  constructor() {
    this.el = document.getElementById('ctx-popover');
    this.eyebrowEl = document.getElementById('ctx-pop-eyebrow');
    this.titleEl = document.getElementById('ctx-pop-title');
    this.bodyEl = document.getElementById('ctx-pop-body');
    this.metaEl = document.getElementById('ctx-pop-meta');

    this._showTimer = null;
    this._activeNode = null;
    this._bindEvents();
  }

  _bindEvents() {
    document.addEventListener('pointerover', (e) => {
      const resolved = this._resolveTarget(e.target);
      if (!resolved) {
        if (this._activeNode && !e.target.closest?.('#ctx-popover')) {
          this.hide();
        }
        return;
      }
      if (resolved.node === this._activeNode) return;
      this._activeNode = resolved.node;
      clearTimeout(this._showTimer);
      this._showTimer = setTimeout(() => {
        if (this._activeNode === resolved.node) {
          this._show(resolved.entry, resolved.extraMeta, resolved.node);
        }
      }, 160);
    });

    document.addEventListener('pointerdown', () => this.hide());
    window.addEventListener('scroll', () => this.hide(), true);
  }

  _resolveTarget(rawEl) {
    if (!rawEl || !(rawEl instanceof Element)) return null;

    // 1. Explicit data-ctx attribute
    const explicit = rawEl.closest('[data-ctx]');
    if (explicit) {
      const key = explicit.dataset.ctx;
      if (KNOWLEDGE_DB[key]) return { node: explicit, entry: KNOWLEDGE_DB[key], extraMeta: explicit.textContent?.trim().slice(0, 60) };
    }

    // 2. Top-bar HUD fields & epistemic badge
    if (rawEl.closest('.badge-ops')) return { node: rawEl.closest('.badge-ops'), entry: KNOWLEDGE_DB['badge-ops'] };
    if (rawEl.closest('#hud-spectral')) return { node: rawEl.closest('#hud-spectral'), entry: KNOWLEDGE_DB['hud-spectral'], extraMeta: `ACTIVE: ${rawEl.textContent}` };
    if (rawEl.closest('#hud-teff')) return { node: rawEl.closest('#hud-teff'), entry: KNOWLEDGE_DB['hud-teff'], extraMeta: `ACTIVE: ${rawEl.textContent}` };
    if (rawEl.closest('#hud-rad')) return { node: rawEl.closest('#hud-rad'), entry: KNOWLEDGE_DB['hud-rad'], extraMeta: `ACTIVE: ${rawEl.textContent}` };
    if (rawEl.closest('#hud-dist')) return { node: rawEl.closest('#hud-dist'), entry: KNOWLEDGE_DB['hud-dist'], extraMeta: `ACTIVE: ${rawEl.textContent}` };

    // 3. Panel B Star Telemetry cells
    const stg = rawEl.closest('.stg-cell');
    if (stg) {
      const k = (stg.querySelector('.stg-k')?.textContent || '').toUpperCase();
      const v = stg.querySelector('.stg-v')?.textContent || '';
      if (k.includes('1 R⊕')) return { node: stg, entry: KNOWLEDGE_DB['stg-1re'], extraMeta: `MEASURED: ${v}` };
      if (k.includes('HZ ORBIT')) return { node: stg, entry: KNOWLEDGE_DB['stg-hz'], extraMeta: `COMPUTED: ${v}` };
      if (k.includes('LIGHT-TIME')) return { node: stg, entry: KNOWLEDGE_DB['stg-lighttime'], extraMeta: `ACTIVE: ${v}` };
      if (k.includes('L★')) return { node: stg, entry: KNOWLEDGE_DB['stg-lum'], extraMeta: `ACTIVE: ${v}` };
    }

    // 4. Panel E 8-Gate Vetting Matrix tiles
    const gate = rawEl.closest('.vet-gate, .gate-card');
    if (gate) {
      const txt = (gate.textContent || '').toUpperCase();
      if (txt.includes('ODD')) return { node: gate, entry: KNOWLEDGE_DB['gate-oddeven'], extraMeta: txt.slice(0, 48) };
      if (txt.includes('SEC')) return { node: gate, entry: KNOWLEDGE_DB['gate-secondary'], extraMeta: txt.slice(0, 48) };
      if (txt.includes('FLAT')) return { node: gate, entry: KNOWLEDGE_DB['gate-flatness'], extraMeta: txt.slice(0, 48) };
      if (txt.includes('SAP')) return { node: gate, entry: KNOWLEDGE_DB['gate-sap'], extraMeta: txt.slice(0, 48) };
      if (txt.includes('CEN')) return { node: gate, entry: KNOWLEDGE_DB['gate-centroid'], extraMeta: txt.slice(0, 48) };
      if (txt.includes('SECTOR') || txt.includes('MULTI')) return { node: gate, entry: KNOWLEDGE_DB['gate-sector'], extraMeta: txt.slice(0, 48) };
      if (txt.includes('DOM')) return { node: gate, entry: KNOWLEDGE_DB['gate-dominance'], extraMeta: txt.slice(0, 48) };
      if (txt.includes('SNR') || txt.includes('SDE')) return { node: gate, entry: KNOWLEDGE_DB['gate-snr'], extraMeta: txt.slice(0, 48) };
    }

    // 5. Panel E Physics Pills & Panel F CROWDSAP
    if (rawEl.closest('#phys-dur-pill')) return { node: rawEl.closest('#phys-dur-pill'), entry: KNOWLEDGE_DB['phys-dur'], extraMeta: rawEl.textContent };
    if (rawEl.closest('#phys-prot-pill')) return { node: rawEl.closest('#phys-prot-pill'), entry: KNOWLEDGE_DB['phys-prot'], extraMeta: rawEl.textContent };
    if (rawEl.closest('#pixel-crowdsap-tag')) return { node: rawEl.closest('#pixel-crowdsap-tag'), entry: KNOWLEDGE_DB['crowdsap'], extraMeta: rawEl.textContent };

    // 6. Edge-case flag badges
    const flagEl = rawEl.closest('.edge-flag, .flag-chip');
    if (flagEl) {
      const fTxt = (flagEl.textContent || '').trim().toUpperCase().replace(/\s+/g, '_');
      for (const [k, entry] of Object.entries(KNOWLEDGE_DB)) {
        if (k.startsWith('flag-') && fTxt.includes(k.slice(5))) {
          return { node: flagEl, entry, extraMeta: `FLAG: ${fTxt}` };
        }
      }
    }

    return null;
  }

  _show(entry, extraMeta, anchorNode) {
    if (!this.el || !entry) return;
    this.el.className = `ctx-popover tone-${entry.tone || 'cyan'} visible`;
    if (this.eyebrowEl) this.eyebrowEl.textContent = entry.eyebrow;
    if (this.titleEl) this.titleEl.textContent = entry.title;
    if (this.bodyEl) this.bodyEl.textContent = entry.body;
    if (this.metaEl) {
      this.metaEl.textContent = extraMeta || '';
      this.metaEl.classList.toggle('hidden', !extraMeta);
    }

    const rect = anchorNode.getBoundingClientRect();
    const popW = Math.min(310, window.innerWidth - 20);
    const popH = this.el.offsetHeight || 120;
    let left = rect.left + rect.width * 0.5 - popW * 0.5;
    left = clamp(left, 10, window.innerWidth - popW - 10);

    // Prefer placing below anchor, flip above if near bottom edge
    let top = rect.bottom + 8;
    if (top + popH > window.innerHeight - 10) {
      top = Math.max(10, rect.top - popH - 8);
    }

    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
  }

  hide() {
    clearTimeout(this._showTimer);
    this._activeNode = null;
    this.el?.classList.remove('visible');
  }
}
