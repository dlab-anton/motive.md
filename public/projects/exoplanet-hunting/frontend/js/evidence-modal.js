// ============================================================================
// Exoplanet.md — Raw Evidence, FITS Header & Reproducibility Inspector Modal
// ============================================================================

import { copyToClipboard, escapeHtml, fmtNum } from './constants.js';

export class EvidenceModal {
  constructor(getContextFn) {
    this.getContext = getContextFn || (() => ({}));
    this.modal = document.getElementById('modal-evidence');
    this.backdrop = document.getElementById('evidence-backdrop');
    this.btnClose = document.getElementById('btn-close-evidence');
    this.titleEl = document.getElementById('evidence-modal-title');
    this.subEl = document.getElementById('evidence-modal-sub');
    this.secSelect = document.getElementById('evidence-sector-select');
    this.headersTableBody = document.getElementById('evidence-headers-body');
    this.jsonPre = document.getElementById('evidence-json-pre');
    this.reproPre = document.getElementById('evidence-repro-pre');
    this.provenanceList = document.getElementById('evidence-provenance-list');
    this.btnCopyJson = document.getElementById('btn-copy-json');
    this.btnDownloadJson = document.getElementById('btn-download-json');
    this.btnCopyRepro = document.getElementById('btn-copy-repro');

    this.activeTab = 'headers';
    this._activeSectorIdx = 0;
    this._bindEvents();
  }

  _bindEvents() {
    this.btnClose?.addEventListener('click', () => this.close());
    this.backdrop?.addEventListener('click', () => this.close());

    this.modal?.querySelectorAll('.ev-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        this.activeTab = tab.dataset.evTab || 'headers';
        this.modal.querySelectorAll('.ev-tab').forEach((t) => t.classList.toggle('active', t === tab));
        document.getElementById('ev-pane-headers')?.classList.toggle('hidden', this.activeTab !== 'headers');
        document.getElementById('ev-pane-json')?.classList.toggle('hidden', this.activeTab !== 'json');
        document.getElementById('ev-pane-repro')?.classList.toggle('hidden', this.activeTab !== 'repro');
      });
    });

    this.secSelect?.addEventListener('change', () => {
      this._activeSectorIdx = Number(this.secSelect.value) || 0;
      this._renderHeaders();
    });

    this.btnCopyJson?.addEventListener('click', async () => {
      const ok = await copyToClipboard(this.jsonPre?.textContent || '');
      if (ok && this.btnCopyJson) {
        this.btnCopyJson.textContent = 'COPIED ✓';
        setTimeout(() => { this.btnCopyJson.textContent = 'COPY JSON'; }, 900);
      }
    });

    this.btnDownloadJson?.addEventListener('click', () => {
      const { target } = this.getContext();
      const text = this.jsonPre?.textContent || '{}';
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `exoplanet-md-TIC${target?.ticId || 'target'}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    this.btnCopyRepro?.addEventListener('click', async () => {
      const ok = await copyToClipboard(this.reproPre?.textContent || '');
      if (ok && this.btnCopyRepro) {
        this.btnCopyRepro.textContent = 'COPIED ✓';
        setTimeout(() => { this.btnCopyRepro.textContent = 'COPY CLI'; }, 900);
      }
    });
  }

  open(defaultTab = 'headers') {
    if (!this.modal) return;
    const { run, target, activeSectorIdx } = this.getContext();
    this._activeSectorIdx = activeSectorIdx || 0;
    this.activeTab = defaultTab;

    this.modal.querySelectorAll('.ev-tab').forEach((t) => t.classList.toggle('active', t.dataset.evTab === defaultTab));
    document.getElementById('ev-pane-headers')?.classList.toggle('hidden', defaultTab !== 'headers');
    document.getElementById('ev-pane-json')?.classList.toggle('hidden', defaultTab !== 'json');
    document.getElementById('ev-pane-repro')?.classList.toggle('hidden', defaultTab !== 'repro');

    if (this.titleEl) this.titleEl.textContent = `RAW EVIDENCE INSPECTOR // ${target?.label || 'NO TARGET'}`;
    if (this.subEl) {
      this.subEl.textContent = `RUN ${run?.runId || '—'} · PIPELINE ${run?.pipelineVersion || '—'} · CODE SHA ${(run?.codeSha256 || '—').slice(0, 14)}`;
    }

    this._populateSectorSelect(target);
    this._renderHeaders();
    this._renderJson();
    this._renderRepro();

    this.modal.classList.remove('hidden');
  }

  close() {
    this.modal?.classList.add('hidden');
  }

  isOpen() {
    return this.modal ? !this.modal.classList.contains('hidden') : false;
  }

  _populateSectorSelect(target) {
    if (!this.secSelect) return;
    const sectors = target?.sectors || [];
    if (!sectors.length) {
      this.secSelect.innerHTML = '<option value="0">NO SECTORS</option>';
      return;
    }
    this.secSelect.innerHTML = sectors.map((s, idx) =>
      `<option value="${idx}"${idx === this._activeSectorIdx ? ' selected' : ''}>SECTOR ${s.sector} (CAM ${s.camera ?? '?'} · CCD ${s.ccd ?? '?'})</option>`
    ).join('');
  }

  _renderHeaders() {
    if (!this.headersTableBody) return;
    const { target } = this.getContext();
    const sec = (target?.sectors || [])[this._activeSectorIdx] || (target?.sectors || [])[0];
    if (!sec) {
      this.headersTableBody.innerHTML = '<tr><td colspan="2" class="muted">No FITS sector selected.</td></tr>';
      return;
    }

    const star = target?.star || {};
    const hdrs = (sec.fitsHeaders && Object.keys(sec.fitsHeaders).length > 0)
      ? sec.fitsHeaders
      : {
          OBJECT: `TIC ${target?.ticId || '—'}`,
          TICID: target?.ticId || '—',
          SECTOR: sec.sector ?? '—',
          CAMERA: sec.camera ?? '—',
          CCD: sec.ccd ?? '—',
          TIMESYS: 'TDB',
          BJDREFI: 2457000,
          TEFF: star.teff ?? '—',
          RADIUS: star.radiusRsun ?? '—',
          LOGG: star.logg ?? '—',
          TESSMAG: star.tmag ?? '—',
          RA_OBJ: star.raDeg ?? '—',
          DEC_OBJ: star.decDeg ?? '—',
          CROWDSAP: sec.crowdsap ?? star.crowdsap ?? '—',
          FLFRCSAP: sec.flfrcsap ?? star.flfrcsap ?? '—',
          EXPOSURE: sec.exposureDays !== null ? `${fmtNum(sec.exposureDays, 3)} d` : '—',
          SHA256: sec.sha256 || '—',
          MAST_URI: sec.uri || '—',
        };

    this.headersTableBody.innerHTML = Object.entries(hdrs).map(([k, v]) =>
      `<tr><td class="hdr-key">${escapeHtml(k)}</td><td class="hdr-val">${escapeHtml(typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '—'))}</td></tr>`
    ).join('');
  }

  _renderJson() {
    if (!this.jsonPre) return;
    const { run, target } = this.getContext();
    if (!target) {
      this.jsonPre.textContent = '// No target loaded';
      return;
    }
    // Truncate bulky numeric arrays slightly for fast responsive display while keeping full metadata
    const compact = JSON.parse(JSON.stringify(target));
    for (const s of (compact.sectors || [])) {
      if (s.lightcurve?.t?.length > 24) {
        s.lightcurve = {
          t0Ref: s.lightcurve.t0Ref,
          points: s.lightcurve.t.length,
          trimWindows: s.lightcurve.trimWindows,
          flareCount: (s.lightcurve.flareT || []).length,
        };
      }
    }
    for (const p of (compact.passes || [])) {
      if (p.blsCurve?.p?.length > 24) p.blsCurve = { points: p.blsCurve.p.length };
      if (p.phaseFold?.phase?.length > 24) p.phaseFold = { points: p.phaseFold.phase.length };
      if (p.individualTransits?.length) p.individualTransits = `${p.individualTransits.length} cutouts`;
    }
    if (compact.deepVet?.tpf) {
      compact.deepVet.tpf = { ...compact.deepVet.tpf, ootImg: '[11x11]', inImg: '[11x11]', diffImg: '[11x11]', aperture: '[11x11]' };
    }
    this.jsonPre.textContent = JSON.stringify({ runId: run?.runId, pipelineVersion: run?.pipelineVersion, target: compact }, null, 2);
  }

  _renderRepro() {
    const { run, target } = this.getContext();
    if (!target) return;
    const secNums = (target.sectors || []).map((s) => s.sector).join(',');
    const defaultCmd = target.deepVet
      ? `python3 cli/exo_console.py run deep-vet --tic ${target.ticId} --sectors ${secNums}`
      : `python3 cli/exo_console.py run target --tic ${target.ticId} --sectors ${secNums || 'all'} --pipeline ${run?.pipelineVersion || 'v3'}`;

    if (this.reproPre) {
      this.reproPre.textContent = target.reproCommand || defaultCmd;
    }

    if (this.provenanceList) {
      const rows = (target.sectors || []).map((s) =>
        `<div class="prov-item">
           <div><span style="color:#00D8FF">S${escapeHtml(s.sector)}</span> · <span>${escapeHtml(s.uri || 'MAST SPOC _lc.fits')}</span></div>
           <div class="muted">SHA-256: ${escapeHtml(s.sha256 || '—')}</div>
         </div>`
      );
      if (target.deepVet?.tpf?.uri) {
        rows.push(
          `<div class="prov-item">
             <div><span style="color:#00FF9D">TPF S${escapeHtml(target.deepVet.tpf.sector)}</span> · <span>${escapeHtml(target.deepVet.tpf.uri)}</span></div>
             <div class="muted">SHA-256: ${escapeHtml(target.deepVet.tpf.sha256 || '—')}</div>
           </div>`
        );
      }
      this.provenanceList.innerHTML = rows.join('') || '<div class="muted">No MAST URI receipts recorded.</div>';
    }
  }
}
