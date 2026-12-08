import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import example from '../../public/projects/triple-star-hunting/example-evidence.json';
import { checkTripleStarEvidence, TRIPLE_STAR_EVIDENCE_FORMAT, TRIPLE_STAR_MAX_BYTES, type TripleStarEvidence } from './triple-star';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');

function fixture(): TripleStarEvidence {
  const digest = sha('tess-spoc-eb-fixture');
  return {
    format: TRIPLE_STAR_EVIDENCE_FORMAT,
    protocolVersion: 'motive.triple-star-hunting.pilot.v1',
    dataKind: 'observational',
    target: { ticId: '209409435' },
    taskKind: 'tertiary-eclipse-search',
    inputs: [{
      uri: 'mast:TESS/product/tess2020020091053-s0021-0000000209409435-0167-s_lc.fits',
      sha256: digest,
      sector: 21,
      timeSystem: 'BJD_TDB',
      fluxProvenance: 'MAST TESS SPOC 2-minute PDCSAP_FLUX with QUALITY==0 mask.',
    }],
    innerBinary: {
      periodDays: 5.7175,
      periodUncertaintyDays: 0.0002,
      epochBjdTdb: 2458872.412,
      primaryDepthPpm: 42000,
      secondaryDepthPpm: 38500,
      eclipseDurationHours: 4.1,
      catalogSource: 'TESS Eclipsing Binary Catalog (Prsa et al. 2022)',
    },
    method: {
      code: { name: 'triple_star_starter.py', version: '1.0.0', sha256: sha('code') },
      commands: ['python triple_star_starter.py --tic 209409435 --sector 21'],
      detrending: 'Iterative median baseline outside inner-binary eclipse windows.',
      search: 'Masked inner-binary residual dip search and O-C eclipse timing extraction.',
    },
    observations: {
      classification: 'triple-candidate',
      tertiaryEvents: [{
        epochBjdTdb: 2458881.25,
        depthPpm: 68000,
        durationHours: 14.2,
        uncertaintyPpm: 900,
        morphology: 'complex-multi-dip',
      }],
      etvSummary: {
        nEclipsesMeasured: 8,
        baselineDays: 26.4,
        rmsResidualsMinutes: 1.8,
        semiAmplitudeMinutes: 9.4,
        candidateOuterPeriodDays: 121.9,
        snr: 8.5,
      },
    },
    outerOrbitalFit: {
      outerPeriodDays: 121.9,
      outerPeriodUncertaintyDays: 0.4,
      outerEpochBjdTdb: 2458881.25,
      outerEpochUncertaintyDays: 0.05,
      eccentricityEstimate: 0.14,
    },
    diagnostics: [
      { name: 'SAP vs PDCSAP consistency', status: 'pass', notes: 'Extra dip matches across SAP and PDCSAP.' },
      { name: 'TPF difference-image centroid', status: 'not-run', notes: 'Deferred to multi-sector follow-up.' },
    ],
    controlResults: [
      { name: 'Known triple control recovery', status: 'pass', notes: 'Recovered tertiary dip within 0.05 d.' },
    ],
    limitations: ['Single-sector run; outer period requires multi-sector or archival holdout confirmation.'],
    summary: 'Masked inner-binary photometry shows an extra multi-dip eclipse and coherent ETV residuals.',
    nextSteps: ['Run fit-blind archival sectors and TPF difference-image centroiding.'],
  };
}

describe('triple-star evidence structural checker', () => {
  it('accepts the public synthetic example and an observational triple-candidate fixture', () => {
    const synth = checkTripleStarEvidence(JSON.stringify(example));
    expect(synth).toEqual({
      ok: true,
      report: {
        format: 'motive.triple-star.structure-check.v1',
        scope: 'STRUCTURE_ONLY',
        scientificStatus: 'NOT_VALIDATED',
        dataKind: 'synthetic',
        taskKind: 'control-recovery',
        classification: 'inconclusive',
        inputCount: 1,
        tertiaryEventCount: 0,
        hasInnerBinary: false,
        hasEtvSummary: false,
        diagnosticCount: 1,
        controlResultCount: 1,
        limitationCount: 1,
        nextStepCount: 1,
      },
    });
    const obs = checkTripleStarEvidence(JSON.stringify(fixture()));
    expect(obs).toMatchObject({
      ok: true,
      report: {
        scope: 'STRUCTURE_ONLY',
        scientificStatus: 'NOT_VALIDATED',
        classification: 'triple-candidate',
        tertiaryEventCount: 1,
        hasInnerBinary: true,
        hasEtvSummary: true,
      },
    });
  });

  it('enforces candidate requirements on innerBinary, tertiaryEvents, and etvSummary', () => {
    const missingBin = fixture();
    delete missingBin.innerBinary;
    expect(checkTripleStarEvidence(JSON.stringify(missingBin))).toMatchObject({ ok: false, error: { code: 'MALFORMED_STRUCTURE' } });

    const missingEvents = fixture();
    missingEvents.observations.tertiaryEvents = [];
    expect(checkTripleStarEvidence(JSON.stringify(missingEvents))).toMatchObject({ ok: false, error: { code: 'MALFORMED_STRUCTURE' } });

    const etvOnly = fixture();
    etvOnly.observations.classification = 'etv-only-candidate';
    etvOnly.observations.tertiaryEvents = [];
    expect(checkTripleStarEvidence(JSON.stringify(etvOnly))).toMatchObject({ ok: true, report: { classification: 'etv-only-candidate', tertiaryEventCount: 0, hasEtvSummary: true } });

    const tooFewEtv = fixture();
    tooFewEtv.observations.classification = 'etv-only-candidate';
    tooFewEtv.observations.tertiaryEvents = [];
    tooFewEtv.observations.etvSummary!.nEclipsesMeasured = 4;
    expect(checkTripleStarEvidence(JSON.stringify(tooFewEtv))).toMatchObject({ ok: false, error: { code: 'INVALID_FIELD' } });
  });

  it('rejects confirmed claims, synthetic candidates, bad eccentricity, duplicate keys, BOM, and oversize payloads', () => {
    const confirmed = fixture();
    confirmed.observations.classification = 'confirmed' as TripleStarEvidence['observations']['classification'];
    expect(checkTripleStarEvidence(JSON.stringify(confirmed))).toMatchObject({ ok: false, error: { code: 'INVALID_FIELD' } });

    const synthCand = structuredClone(example) as unknown as TripleStarEvidence;
    synthCand.observations.classification = 'triple-candidate';
    expect(checkTripleStarEvidence(JSON.stringify(synthCand))).toMatchObject({ ok: false, error: { code: 'INVALID_CLASSIFICATION' } });

    const badEcc = fixture();
    badEcc.outerOrbitalFit!.eccentricityEstimate = 1.0;
    expect(checkTripleStarEvidence(JSON.stringify(badEcc))).toMatchObject({ ok: false, error: { code: 'INVALID_FIELD' } });

    const badMorph = fixture();
    badMorph.observations.tertiaryEvents[0].morphology = 'unknown' as never;
    expect(checkTripleStarEvidence(JSON.stringify(badMorph))).toMatchObject({ ok: false, error: { code: 'INVALID_FIELD' } });

    expect(checkTripleStarEvidence(`\ufeff${JSON.stringify(example)}`)).toMatchObject({ ok: false, error: { code: 'MALFORMED_JSON' } });
    expect(checkTripleStarEvidence('{"a":1,"a":2}')).toMatchObject({ ok: false, error: { code: 'DUPLICATE_KEY' } });
    expect(checkTripleStarEvidence('x'.repeat(TRIPLE_STAR_MAX_BYTES + 1))).toMatchObject({ ok: false, error: { code: 'SIZE_LIMIT' } });
  });
});
