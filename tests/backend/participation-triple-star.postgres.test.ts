import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LedgerKernel } from '../../packages/accounting/src/kernel.ts';
import { applyPostgresMigrations, getPostgresSchemaStatus } from '../../packages/accounting/src/migrations.ts';
import { createParticipationService, EXOPLANET_HUNTING_PARTICIPATION_PROFILE, TRIPLE_STAR_HUNTING_PARTICIPATION_PROFILE,
  type ParticipationAgentContext, type ParticipationService } from '../../server/participation/index.ts';
import { createFindingAssessmentService } from '../../server/research-memory/finding-assessment.ts';
import type { ExperimentProtocol } from '../../src/lib/experiment-protocol.ts';
import type { SubmissionMotiveReference } from '../../src/lib/participation.ts';

const baseUrl = process.env.MOTIVE_TEST_DATABASE_URL;
const pgDescribe = baseUrl ? describe : describe.skip;

pgDescribe('triple-star evidence participation on an isolated PostgreSQL database', () => {
  const databaseName = `motive_triplestar_${randomUUID().replaceAll('-', '')}`;
  const issuer = `operator:triplestar-${randomUUID()}`;
  const sourceOwner = `account:${randomUUID()}`;
  const reviewerOwner = `account:${randomUUID()}`;
  const active = new Set([sourceOwner, reviewerOwner]);
  const tokenSecret = `triplestar-${'t'.repeat(48)}`;
  let admin: Pool; let pool: Pool; let triples: ParticipationService; let exoplanet: ParticipationService;
  let assignmentId: string; let evidence: string; let sourceToken: string;

  beforeAll(async () => {
    const source = new URL(baseUrl!);
    expect(['127.0.0.1', 'localhost']).toContain(source.hostname);
    const adminUrl = new URL(source); adminUrl.pathname = '/postgres';
    admin = new Pool({ connectionString: adminUrl.toString(), max: 1 });
    await admin.query(`CREATE DATABASE ${databaseName}`);
    const isolated = new URL(source); isolated.pathname = `/${databaseName}`;
    pool = new Pool({ connectionString: isolated.toString(), max: 8 });
    await applyPostgresMigrations(pool);
    expect((await getPostgresSchemaStatus(pool)).exact).toBe(true);
    const ledger = new LedgerKernel(pool);
    for (const slug of ['circle-packing', 'exoplanet-hunting', 'triple-star-hunting']) {
      await ledger.createProject({ actorId: issuer, idempotencyKey: randomUUID(), slug,
        visibility: 'PUBLIC', revisionContent: { title: `Isolated ${slug}` } });
    }
    await pool.query(`INSERT INTO motive.account_identities(actor_id,provider,subject_id,status,created_at) VALUES
      ($1,'supabase',$2,'ACTIVE',clock_timestamp()),($3,'supabase',$4,'ACTIVE',clock_timestamp())`,
    [sourceOwner, sourceOwner.slice(8), reviewerOwner, reviewerOwner.slice(8)]);
    triples = createParticipationService(pool, { tokenSecret, issuerActorId: issuer,
      profile: TRIPLE_STAR_HUNTING_PARTICIPATION_PROFILE, isActorActive: actor => active.has(actor) });
    exoplanet = createParticipationService(pool, { tokenSecret, issuerActorId: issuer,
      profile: EXOPLANET_HUNTING_PARTICIPATION_PROFILE, isActorActive: actor => active.has(actor) });
    assignmentId = (await triples.ensureWorkOrder()).id;
    await exoplanet.ensureWorkOrder();
    evidence = await readFile('public/projects/triple-star-hunting/example-evidence.json', 'utf8');
  }, 30_000);

  afterAll(async () => {
    await pool?.end();
    if (admin) {
      try {
        await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()', [databaseName]);
        await admin.query(`DROP DATABASE IF EXISTS ${databaseName}`);
      } finally { await admin.end(); }
    }
  });

  async function connect(owner: string): Promise<ParticipationAgentContext> {
    const joined = await triples.join(owner, 'Triple-star contributor', { projectSlug: 'triple-star-hunting',
      publishDisplayName: true, acceptReferenceTerms: true }, `join-${randomUUID()}`);
    if (owner === sourceOwner) sourceToken = joined.token;
    return triples.authenticateBearer(joined.token);
  }

  async function attempt(context: ParticipationAgentContext, target?: SubmissionMotiveReference, witness = evidence) {
    const claim = await triples.claimAssignment(context, assignmentId, `claim-${randomUUID()}`);
    const proposal = target ? 'Independently recheck the pinned synthetic triple-star evidence.' : 'Record one bounded synthetic triple-star protocol example.';
    const expectation = 'The format checker reports only structure and provenance.';
    const conditions = ['Use the pinned pilot protocol; make no scientific claim.'];
    const experimentProtocol: ExperimentProtocol = { format: 'motive.experiment-protocol.v1',
      procedure: 'triple-star-hunting/isolated-structure-fixture/v1', purpose: target ? 'REPLICATION' : 'CONTROL',
      inputs: target ? [{ name: 'review_target_submission_id', value: target.submissionId }]
        : [{ name: 'fixture', value: 'synthetic-inconclusive-example' }] };
    const motiveReferences = target ? [target] : undefined;
    await triples.declareAssignmentIntent(context, assignmentId, { leaseEpoch: claim.leaseEpoch!, proposal,
      expectation, conditions, experimentProtocol, ...(motiveReferences ? { motiveReferences } : {}) }, `intent-${randomUUID()}`);
    const submission = await triples.submitWitness(context, assignmentId, { leaseEpoch: claim.leaseEpoch!, witness,
      investigation: { format: 'motive.investigation.v1', proposal, expectation, conditions,
        observations: ['The example is synthetic and inconclusive; no TESS data were analyzed.'],
        assessment: 'The report checks bundle structure only.', nextAction: 'Run a calibrated control on public TESS EB data.',
        experimentProtocol, ...(motiveReferences ? { motiveReferences } : {}) } }, `submit-${randomUUID()}`);
    const report = await triples.publicReport(submission.id);
    const reference = { submissionId: submission.id, reportDigest: String(report.reportDigest),
      artifactDigest: submission.artifactSha256 };
    await triples.createPostCheckAssessment(context, submission.id, { reportDigest: reference.reportDigest,
      assessment: 'Synthetic record only; no triple or circumbinary candidate is established.', nextAction: 'Continue with public MAST EB products.' },
    `post-${randomUUID()}`);
    await triples.createSubmissionReproducibility(context, submission.id, { reportDigest: reference.reportDigest,
      solverSource: 'NO_ANALYSIS: structural fixture', trialResults: 'Synthetic example; no TESS EB result.' }, `repro-${randomUUID()}`);
    await triples.completeAssignment(context, assignmentId, { leaseEpoch: claim.leaseEpoch!, submissionId: submission.id },
      `complete-${randomUUID()}`);
    return { submission, report, reference };
  }

  it('retains structurally valid triple-star evidence, isolates keys from exoplanet-hunting, and completes peer finding review', async () => {
    const source = await connect(sourceOwner);
    const reviewer = await connect(reviewerOwner);
    expect((await triples.agentWorkQueue(source)).nextTask).toMatchObject({ kind: 'DISCOVERY' });

    const sourceRecord = await attempt(source);
    expect(sourceRecord.submission).toMatchObject({ reportStatus: 'VALID', exactScore: null,
      exceedsReference: null, acceptance: 'PENDING' });
    const row = await pool.query(`SELECT witness_format,report::text,exact_score,exceeds_reference
      FROM motive.participation_submission_artifacts WHERE submission_id=$1`, [sourceRecord.submission.id]);
    expect(row.rows[0]).toMatchObject({ witness_format: 'motive.triple-star.evidence.v1', report: 'VALID',
      exact_score: null, exceeds_reference: null });

    const projection = await triples.publicProjection();
    expect(projection).toMatchObject({ project: { slug: 'triple-star-hunting', lifecycle: 'RESULTS_AVAILABLE' },
      totalSubmissions: 1, bestChecked: null, bestAccepted: null });
    expect((await exoplanet.publicProjection()).totalSubmissions).toBe(0);
    await expect(exoplanet.authenticateBearer(sourceToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

    await attempt(reviewer);
    expect((await triples.agentWorkQueue(reviewer)).nextTask).toMatchObject({ kind: 'VALIDATION',
      reason: 'PEER_VALIDATION_DUE', target: { reference: sourceRecord.reference } });
    const reviewRecord = await attempt(reviewer, sourceRecord.reference);
    expect((await triples.agentWorkQueue(reviewer)).nextTask).toMatchObject({ kind: 'FINDING_REVIEW',
      reason: 'COMPLETED_REPLICATION_PENDING_REVIEW' });
    const finding = createFindingAssessmentService({ pool, isActorActive: actor => active.has(actor) });
    const preview = await finding.previewFromAgent(reviewer, reviewRecord.submission.id, sourceRecord.submission.id);
    expect(preview.package).toMatchObject({ format: 'motive.finding-review-package/0.2',
      project: { slug: 'triple-star-hunting' } });
    const decision = await finding.decideFromAgent(reviewer, reviewRecord.submission.id, sourceRecord.submission.id,
      { packageDigest: preview.packageDigest, expectedDecisionId: null, decision: 'ACCEPT', outcome: 'INCONCLUSIVE',
        finding: 'The independent synthetic replication supports only that the triple-star example bundle has the expected structure.',
        limitations: 'No observed TESS eclipsing binary products, ETVs, or tertiary eclipses were measured.',
        novelty: 'DISTINCT', duplicateOfSubmissionId: null,
        rationale: 'Retain this bounded structural finding as inconclusive scientific evidence.' },
      `finding-${randomUUID()}`);
    expect(decision).toMatchObject({ decision: 'ACCEPT', outcome: 'INCONCLUSIVE', reviewSubmissionId: reviewRecord.submission.id });

    const invalid = JSON.parse(evidence) as { observations: { classification: string } };
    invalid.observations.classification = 'confirmed';
    const rejected = await attempt(source, undefined, JSON.stringify(invalid));
    expect(rejected.submission).toMatchObject({ reportStatus: 'REJECTED', exactScore: null,
      exceedsReference: null, acceptance: 'PENDING' });
  }, 60_000);
});
