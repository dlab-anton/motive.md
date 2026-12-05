import { describe, expect, it } from 'vitest';
import { getProject, projects } from './projects';

describe('project catalog frontend metadata', () => {
  it('declares an official featured frontend for exoplanet-hunting with safe relative paths and preview', () => {
    const exo = getProject('exoplanet-hunting');
    expect(exo?.featured).toBe(true);
    expect(exo?.frontend).toBeDefined();
    expect(exo?.frontend?.href).toBe('/projects/exoplanet-hunting/frontend/');
    expect(exo?.frontend?.guideHref).toBe('/agents/exoplanet-hunting/FRONTEND.md');
    expect(exo?.frontend?.previewImage).toBe('/projects/exoplanet-hunting/frontend/preview.svg');
    expect(exo?.frontend?.publicDataSummary).toContain('motive.md');
    expect(exo?.frontend?.localStreamSummary).toContain('127.0.0.1:8765');
    expect(exo?.frontend?.figure?.src).toBe('/projects/exoplanet-hunting/frontend/toi-270c-fold.svg');
  });

  it('distinguishes projects without a dedicated frontend', () => {
    const withoutFrontend = projects.filter(p => !p.frontend).map(p => p.id);
    expect(withoutFrontend).toEqual(['circle-packing', 'matmul-4x4x4']);
  });
});
