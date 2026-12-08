/**
 * Per-project participation profile. Everything the external contribution
 * loop needs to know about one project's checker, reference and work-order
 * terms lives here, so the service itself carries no project literals.
 *
 * The circle-packing profile reproduces the values the service used before
 * profiles existed, byte for byte where they are digested (the evaluation
 * profile, the work-order terms and the report envelope).
 */
import { checkCirclePackingWitness, type CirclePackingCheck } from '../../src/lib/circle-packing.ts';
import { compareCirclePackingWitnesses } from '../../src/lib/circle-packing-equivalence.ts';
import { checkMatmulWitness, MATMUL_4X4X4_PROFILE, MATMUL_4X4X4_REFERENCE_RANK, MATMUL_MAX_ABS_COEFFICIENT,
  MATMUL_WITNESS_FORMAT, type MatmulCheck } from '../../src/lib/matmul.ts';
import { checkExoplanetEvidence, EXOPLANET_EVIDENCE_FORMAT, EXOPLANET_MAX_BYTES,
  type ExoplanetCheck } from '../../src/lib/exoplanet.ts';
import { checkTripleStarEvidence, TRIPLE_STAR_EVIDENCE_FORMAT, TRIPLE_STAR_MAX_BYTES,
  type TripleStarCheck } from '../../src/lib/triple-star.ts';

export type CheckedWitnessOutcome =
  | { ok: true; exactScore: string | null; exceedsReference: boolean | null; result: CirclePackingCheck | MatmulCheck | ExoplanetCheck | TripleStarCheck }
  | { ok: false; result: CirclePackingCheck | MatmulCheck | ExoplanetCheck | TripleStarCheck };

export type ParticipationProjectProfile = {
  slug: string;
  unavailableMessage: string;
  workOrderKey: string;
  workOrderRevision: number;
  agreementId: string;
  /** Frozen input identity recorded as the work order input and every submission's base commit. */
  referenceCommit: string;
  referenceWitnessDigest: string;
  /** Whether a larger or a smaller exact score is better. */
  objectiveDirection: 'MAXIMIZE' | 'MINIMIZE' | 'NONE';
  checker: { format: string; version: number; sourceDigest: string };
  witnessFormat: string;
  /** Hard cap enforced by the service and by the artifact table's byte constraint. */
  maximumWitnessBytes: number;
  licenseRef: string;
  allowedEffects: readonly string[];
  workOrderObjective: string;
  artifactManifestFormat: string;
  reportFormat: string;
  /** Canonicalised and digested into the work order's evaluation profile digest. */
  evaluationProfile: Record<string, unknown>;
  check: (witness: string) => CheckedWitnessOutcome;
  /** Exact structural comparison of two valid witnesses, where a family defines one. */
  compareWitnesses?: (left: string, right: string) => ReturnType<typeof compareCirclePackingWitnesses>;
};

const CIRCLE_CHECKER_SOURCE_DIGEST = 'sha256:a2f9904fe0359edda76b41b6c840b2ff219288c9cb8671d85376c1b1c0693559';
const CIRCLE_REFERENCE_WITNESS_DIGEST = 'sha256:4ac26276b59f1978b86d100df831863a23df1d7756baba3ad542d3004afb575e';
const CIRCLE_REFERENCE_SCORE = '5.29109518547430697';

export const CIRCLE_PACKING_PARTICIPATION_PROFILE: ParticipationProjectProfile = Object.freeze({
  slug: 'circle-packing',
  unavailableMessage: 'The public circle-packing project is unavailable.',
  workOrderKey: 'circle-packing-external',
  workOrderRevision: 1,
  agreementId: 'circle-packing-external-v1',
  referenceCommit: '80f08aa72d9d85d7d9d2a871825b46bdec471bb2',
  referenceWitnessDigest: CIRCLE_REFERENCE_WITNESS_DIGEST,
  objectiveDirection: 'MAXIMIZE',
  checker: Object.freeze({ format: 'motive.csqv.local-check.v1', version: 1, sourceDigest: CIRCLE_CHECKER_SOURCE_DIGEST }),
  witnessFormat: 'motive.csqv.witness.v1',
  maximumWitnessBytes: 32768,
  licenseRef: 'circle-packing-reference-terms-v1',
  allowedEffects: Object.freeze(['submit-data-only-circle-witness']),
  workOrderObjective: `Run one bounded N=101 witness test, retain its exact checker outcome, and compare its radius sum with ${CIRCLE_REFERENCE_SCORE}.`,
  artifactManifestFormat: 'motive.external-circle-artifact/0.1',
  reportFormat: 'motive.csqv.checked-report.v1',
  evaluationProfile: Object.freeze({ format: 'motive.csqv.local-check.v1', version: 1,
    sourceDigest: CIRCLE_CHECKER_SOURCE_DIGEST, n: 101,
    witnessFormat: 'motive.csqv.witness.v1', maximumBytes: 32768, maximumDecimalPlaces: 18,
    referenceWitnessDigest: CIRCLE_REFERENCE_WITNESS_DIGEST }),
  check: witness => {
    const checked = checkCirclePackingWitness(witness);
    return checked.ok
      ? { ok: true, exactScore: checked.report.objective.exact_decimal,
        exceedsReference: checked.report.objective.versus_frozen_reference_5_29109518547430697 === 'greater', result: checked }
      : { ok: false, result: checked };
  },
  compareWitnesses: compareCirclePackingWitnesses,
});

const MATMUL_CHECKER_SOURCE_DIGEST = 'sha256:c7755859bab212047e4dddf10728d5fa92cfcbad24eb9a938685277003b99d51';
const MATMUL_REFERENCE_WITNESS_SHA256 = 'f1e033dc772abbfa0546cc8eeb04ae92c4de2358ee29ff9a653cf32fec3cd260';
/** The artifact table caps witnesses at 32 KiB; a 4×4 scheme needs a few KiB. */
const MATMUL_PARTICIPATION_MAX_BYTES = 32768;
const MATMUL_PARTICIPATION_CHECK_PROFILE = Object.freeze({ ...MATMUL_4X4X4_PROFILE, maximumBytes: MATMUL_PARTICIPATION_MAX_BYTES });

export const MATMUL_4X4X4_PARTICIPATION_PROFILE: ParticipationProjectProfile = Object.freeze({
  slug: 'matmul-4x4x4',
  unavailableMessage: 'The public matmul-4x4x4 project is unavailable.',
  workOrderKey: 'matmul-4x4x4-external',
  workOrderRevision: 1,
  agreementId: 'matmul-4x4x4-external-v1',
  // The frozen reference is constructed, not fetched; its witness digest is the input identity.
  referenceCommit: MATMUL_REFERENCE_WITNESS_SHA256,
  referenceWitnessDigest: `sha256:${MATMUL_REFERENCE_WITNESS_SHA256}`,
  objectiveDirection: 'MINIMIZE',
  checker: Object.freeze({ format: 'motive.matmul.local-check.v1', version: 1, sourceDigest: MATMUL_CHECKER_SOURCE_DIGEST }),
  witnessFormat: MATMUL_WITNESS_FORMAT,
  maximumWitnessBytes: MATMUL_PARTICIPATION_MAX_BYTES,
  licenseRef: 'matmul-reference-terms-v1',
  allowedEffects: Object.freeze(['submit-data-only-matmul-scheme']),
  workOrderObjective: `Run one bounded 4×4×4 integer-scheme test, retain its exact checker outcome, and compare its number of products with ${MATMUL_4X4X4_REFERENCE_RANK}.`,
  artifactManifestFormat: 'motive.external-matmul-artifact/0.1',
  reportFormat: 'motive.matmul.checked-report.v1',
  evaluationProfile: Object.freeze({ format: 'motive.matmul.local-check.v1', version: 1,
    sourceDigest: MATMUL_CHECKER_SOURCE_DIGEST, shape: [4, 4, 4], ring: 'Z',
    witnessFormat: MATMUL_WITNESS_FORMAT, maximumBytes: MATMUL_PARTICIPATION_MAX_BYTES,
    maximumAbsCoefficient: MATMUL_MAX_ABS_COEFFICIENT,
    referenceWitnessDigest: `sha256:${MATMUL_REFERENCE_WITNESS_SHA256}`, referenceRank: MATMUL_4X4X4_REFERENCE_RANK }),
  check: witness => {
    const checked = checkMatmulWitness(witness, MATMUL_PARTICIPATION_CHECK_PROFILE);
    return checked.ok
      ? { ok: true, exactScore: String(checked.report.rank), exceedsReference: checked.report.versus_frozen_reference === 'less', result: checked }
      : { ok: false, result: checked };
  },
});

// Pilot input identity. Advance the work-order revision when this public plan changes.
const EXOPLANET_PILOT_PROTOCOL_SHA256 = '715c23084375419c2f58ccb50516f5c37c2a1d425ffb4623653c16dfe5d94b07';
const EXOPLANET_CHECKER_SOURCE_DIGEST = 'sha256:1dbb12d1f1276840b94189c3be5897ad6f0834a1bddb0d9eae9f4b51ff1dc2c2';

export const EXOPLANET_HUNTING_PARTICIPATION_PROFILE: ParticipationProjectProfile = Object.freeze({
  slug: 'exoplanet-hunting',
  unavailableMessage: 'The public exoplanet-hunting project is unavailable.',
  workOrderKey: 'exoplanet-hunting-external',
  workOrderRevision: 1,
  agreementId: 'exoplanet-hunting-external-v1',
  referenceCommit: EXOPLANET_PILOT_PROTOCOL_SHA256,
  referenceWitnessDigest: `sha256:${EXOPLANET_PILOT_PROTOCOL_SHA256}`,
  objectiveDirection: 'NONE',
  checker: Object.freeze({ format: 'motive.exoplanet.evidence-check.v1', version: 1,
    sourceDigest: EXOPLANET_CHECKER_SOURCE_DIGEST }),
  witnessFormat: EXOPLANET_EVIDENCE_FORMAT,
  maximumWitnessBytes: EXOPLANET_MAX_BYTES,
  licenseRef: 'exoplanet-evidence-terms-v1',
  allowedEffects: Object.freeze(['submit-data-only-exoplanet-evidence']),
  workOrderObjective: 'Record one bounded, reproducible analysis of public TESS data or a control. Retain provenance, null and inconclusive outcomes, and independent review. Structural acceptance does not validate or confirm a planet.',
  artifactManifestFormat: 'motive.external-exoplanet-artifact/0.1',
  reportFormat: 'motive.exoplanet.checked-evidence.v1',
  evaluationProfile: Object.freeze({ format: 'motive.exoplanet.evidence-check.v1', version: 1,
    sourceDigest: EXOPLANET_CHECKER_SOURCE_DIGEST, witnessFormat: EXOPLANET_EVIDENCE_FORMAT,
    maximumBytes: EXOPLANET_MAX_BYTES, protocolDigest: `sha256:${EXOPLANET_PILOT_PROTOCOL_SHA256}`,
    scope: 'structure-only', provenanceStatus: 'DECLARED_NOT_VERIFIED', scientificStatus: 'NOT_VALIDATED' }),
  check: witness => {
    const checked = checkExoplanetEvidence(witness);
    return checked.ok
      ? { ok: true, exactScore: null, exceedsReference: null, result: checked }
      : { ok: false, result: checked };
  },
});

// Pilot input identity. Advance the work-order revision when this public plan changes.
const TRIPLE_STAR_PILOT_PROTOCOL_SHA256 = '27ac49fc88a069417a9746d4d4d2c16e680a9197970e4bdc72c0ff331e6aedd9';
const TRIPLE_STAR_CHECKER_SOURCE_DIGEST = 'sha256:330f6ce02697a256c19ae0fcb6238d5a257452d02d4424a0f3e1e4dd2d6cc843';

export const TRIPLE_STAR_HUNTING_PARTICIPATION_PROFILE: ParticipationProjectProfile = Object.freeze({
  slug: 'triple-star-hunting',
  unavailableMessage: 'The public triple-star-hunting project is unavailable.',
  workOrderKey: 'triple-star-hunting-external',
  workOrderRevision: 1,
  agreementId: 'triple-star-hunting-external-v1',
  referenceCommit: TRIPLE_STAR_PILOT_PROTOCOL_SHA256,
  referenceWitnessDigest: `sha256:${TRIPLE_STAR_PILOT_PROTOCOL_SHA256}`,
  objectiveDirection: 'NONE',
  checker: Object.freeze({ format: 'motive.triple-star.evidence-check.v1', version: 1,
    sourceDigest: TRIPLE_STAR_CHECKER_SOURCE_DIGEST }),
  witnessFormat: TRIPLE_STAR_EVIDENCE_FORMAT,
  maximumWitnessBytes: TRIPLE_STAR_MAX_BYTES,
  licenseRef: 'triple-star-evidence-terms-v1',
  allowedEffects: Object.freeze(['submit-data-only-triple-star-evidence']),
  workOrderObjective: 'Record one bounded, reproducible analysis of a public TESS eclipsing binary or control for tertiary eclipses, ETVs, or circumbinary transits. Retain provenance, blend/spot checks, null and inconclusive outcomes, and independent review. Structural acceptance does not confirm a multiple star or planet.',
  artifactManifestFormat: 'motive.external-triple-star-artifact/0.1',
  reportFormat: 'motive.triple-star.checked-evidence.v1',
  evaluationProfile: Object.freeze({ format: 'motive.triple-star.evidence-check.v1', version: 1,
    sourceDigest: TRIPLE_STAR_CHECKER_SOURCE_DIGEST, witnessFormat: TRIPLE_STAR_EVIDENCE_FORMAT,
    maximumBytes: TRIPLE_STAR_MAX_BYTES, protocolDigest: `sha256:${TRIPLE_STAR_PILOT_PROTOCOL_SHA256}`,
    scope: 'structure-only', provenanceStatus: 'DECLARED_NOT_VERIFIED', scientificStatus: 'NOT_VALIDATED' }),
  check: witness => {
    const checked = checkTripleStarEvidence(witness);
    return checked.ok
      ? { ok: true, exactScore: null, exceedsReference: null, result: checked }
      : { ok: false, result: checked };
  },
});

/** Projects the participation loop can serve besides the default circle-packing project. */
export const ADDITIONAL_PARTICIPATION_PROFILES: readonly ParticipationProjectProfile[] = Object.freeze([
  MATMUL_4X4X4_PARTICIPATION_PROFILE, EXOPLANET_HUNTING_PARTICIPATION_PROFILE, TRIPLE_STAR_HUNTING_PARTICIPATION_PROFILE]);

export const PARTICIPATION_PROFILES: readonly ParticipationProjectProfile[] = Object.freeze([
  CIRCLE_PACKING_PARTICIPATION_PROFILE, ...ADDITIONAL_PARTICIPATION_PROFILES]);

export function participationProfileForSlug(slug: string): ParticipationProjectProfile | null {
  return PARTICIPATION_PROFILES.find(profile => profile.slug === slug) ?? null;
}
