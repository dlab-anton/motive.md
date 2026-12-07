import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReplaySourceStore } from '../../public/projects/exoplanet-hunting/frontend/js/replay-source-store.js';
import { PUBLIC_REPLAY_IDS } from '../../public/projects/exoplanet-hunting/frontend/js/public-replay-ids.js';

const frontend = new URL('../../public/projects/exoplanet-hunting/frontend/', import.meta.url);
const archive = JSON.parse(readFileSync(new URL('data/manifest.json', frontend), 'utf8'));
const published = archive.runs[0];
const localRun = { runId: 'synthetic_local_replay', order: 999, targetCount: 2, counts: { CANDIDATE: 1 } };
const bridge = 'http://127.0.0.1:8765';
const localManifest = { generatedUtc: 'local', runs: [published, localRun], discoverySlugs: {
  '1001': { runId: published.runId }, '1002': { runId: localRun.runId },
} };

function setup(href = 'https://motive.example/projects/exoplanet-hunting/frontend/') {
  const location = new URL(href);
  vi.stubGlobal('window', { location });
  return new ReplaySourceStore();
}

afterEach(() => vi.unstubAllGlobals());

describe('Exoplanet console replay sources', () => {
  it('ships exactly the published run IDs and resolves a known share against the hosted archive on loopback', async () => {
    expect(PUBLIC_REPLAY_IDS).toEqual(new Set(archive.runs.map(run => run.runId)));
    const store = setup(`${bridge}/`);
    const canonical = 'https://motive.md/projects/exoplanet-hunting/frontend/data';
    store._fetchJson = vi.fn(async url => {
      const path = String(url);
      expect(path.startsWith(`${canonical}/`)).toBe(true);
      return JSON.parse(readFileSync(new URL(`data/${path.slice(canonical.length + 1)}`, frontend), 'utf8'));
    });
    const manifest = await store.loadManifest();
    const share = Object.values(manifest.discoverySlugs)[0];
    expect(store.isPublicRun(share.runId)).toBe(true);
    expect((await store.getRun(share.runId)).runId).toBe(share.runId);
    expect(await store.getRun(localRun.runId)).toBeNull();
    expect(store._fetchJson).toHaveBeenCalledTimes(2);
  });

  it('clears Public immediately, polls the offline bridge, and scopes all recovered data to Local IDs', async () => {
    const store = setup();
    store._fetchJson = vi.fn()
      .mockResolvedValueOnce(archive)
      .mockRejectedValueOnce(new Error('Bridge offline'))
      .mockResolvedValueOnce(localManifest)
      .mockResolvedValueOnce({ targets: [{ runId: published.runId }, { runId: localRun.runId, ticId: '1002' }] })
      .mockResolvedValueOnce({ contributors: [{ runIds: [published.runId, localRun.runId], replayRunId: published.runId, targetsScanned: 999 }] });
    await store.loadManifest();
    const switching = store.setDataSource('LOCAL');
    expect(store.isLocalMode()).toBe(true);
    expect(store.manifest).toBeNull();
    expect(await switching).toMatchObject({ ok: false, error: 'Bridge offline' });
    expect(store.usingFallback).toBe(false);
    expect(await store.getRun(published.runId)).toBeNull();
    expect(await store.loadCatalogIndex()).toBeNull();
    expect(await store.checkForUpdates()).toMatchObject({ ok: true, updated: true });
    expect(store._fetchJson).toHaveBeenNthCalledWith(3, `${bridge}/data/manifest.json`, expect.anything());
    expect(store.manifest).toMatchObject({ runs: [localRun], totalRuns: 1, totalTargets: 2,
      discoverySlugs: { '1002': { runId: localRun.runId } } });
    expect(await store.loadCatalogIndex()).toMatchObject({ totalTargets: 1, targets: [{ runId: localRun.runId }] });
    expect((await store.loadFleet()).contributors).toMatchObject([{ runIds: [localRun.runId],
      replayRunId: localRun.runId, runsCompleted: 1, targetsScanned: 2 }]);
  });

  it('accepts an empty Local manifest and ignores a late Local refresh after selecting Public', async () => {
    const store = setup();
    let finish;
    store._fetchJson = vi.fn()
      .mockResolvedValueOnce({ runs: [] })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(archive);
    expect(await store.setDataSource('LOCAL')).toMatchObject({ ok: true, manifest: { runs: [], totalTargets: 0 } });
    expect((await store.loadCatalogIndex()).targets).toEqual([]);
    expect((await store.loadFleet()).contributors).toEqual([]);
    const oldPoll = store.checkForUpdates();
    await store.setDataSource('PUBLIC');
    finish(localManifest);
    expect(await oldPoll).toMatchObject({ ok: false, stale: true });
    expect(store.isLocalMode()).toBe(false);
    expect(store.manifest.totalRuns).toBe(archive.totalRuns);
  });
});
