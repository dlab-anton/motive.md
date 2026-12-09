import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LedgerKernel } from '../../packages/accounting/src/kernel.ts';
import { applyPostgresMigrations, getPostgresSchemaStatus } from '../../packages/accounting/src/migrations.ts';
import { applicationSchemaCanStart } from '../../server/app-database.ts';
import { ADDITIONAL_PARTICIPATION_PROFILES, createAdditionalParticipation } from '../../server/participation/index.ts';

const baseUrl = process.env.MOTIVE_TEST_DATABASE_URL;
const pgDescribe = baseUrl ? describe : describe.skip;

/**
 * A project can ship in the catalog before an operator seeds its project row.
 * Startup must admit the seeded projects and skip the rest.
 */
pgDescribe('startup with a catalog project that has no project row', () => {
  const databaseName = `motive_unadmitted_${randomUUID().replaceAll('-', '')}`;
  const issuer = `operator:unadmitted-${randomUUID()}`;
  const seeded = ['circle-packing', 'matmul-4x4x4', 'exoplanet-hunting'];
  let admin: Pool; let pool: Pool;

  beforeAll(async () => {
    const source = new URL(baseUrl!);
    expect(['127.0.0.1', 'localhost']).toContain(source.hostname);
    const adminUrl = new URL(source); adminUrl.pathname = '/postgres';
    admin = new Pool({ connectionString: adminUrl.toString(), max: 1 });
    await admin.query(`CREATE DATABASE ${databaseName}`);
    const isolated = new URL(source); isolated.pathname = `/${databaseName}`;
    pool = new Pool({ connectionString: isolated.toString(), max: 4 });
    await applyPostgresMigrations(pool);
    const ledger = new LedgerKernel(pool);
    for (const slug of seeded) {
      await ledger.createProject({ actorId: issuer, idempotencyKey: randomUUID(), slug,
        visibility: 'PUBLIC', revisionContent: { title: `Isolated ${slug}` } });
    }
  }, 30_000);

  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()', [databaseName]);
      await admin.query(`DROP DATABASE IF EXISTS ${databaseName}`);
      await admin.end();
    }
  });

  it('starts on the exact schema, admits seeded projects, and skips the unseeded one', async () => {
    const schema = await getPostgresSchemaStatus(pool);
    expect(schema.exact).toBe(true);
    expect(applicationSchemaCanStart(schema)).toBe(true);

    const unseeded = ADDITIONAL_PARTICIPATION_PROFILES.map(profile => profile.slug).filter(slug => !seeded.includes(slug));
    expect(unseeded).toContain('triple-star-hunting');

    const logged: string[] = [];
    const admitted = await createAdditionalParticipation(pool,
      { tokenSecret: `unadmitted-${'u'.repeat(48)}`, issuerActorId: issuer, isActorActive: () => true },
      {} as Parameters<typeof createAdditionalParticipation>[2], message => logged.push(message));

    expect(admitted.map(item => item.profile.slug)).toEqual(['matmul-4x4x4', 'exoplanet-hunting']);
    expect(logged.map(line => JSON.parse(line))).toEqual(unseeded.map(project =>
      expect.objectContaining({ event: 'participation.project_not_admitted', project })));
  });
});
