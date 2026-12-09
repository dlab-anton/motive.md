import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { LedgerKernel } from '../packages/accounting/src/kernel.ts';
import { getPostgresSchemaStatus, postgresPoolConfigFromEnvironment } from '../packages/accounting/src/migrations.ts';
import { ADDITIONAL_PARTICIPATION_PROFILES } from '../server/participation/profile.ts';
import { getProject } from '../src/lib/projects.ts';

// Creates the curated public project row an additional participation profile
// needs before the application admits it at startup. It issues no key,
// grant, reviewer, or work order; the application creates its own work order.
const USAGE = 'Usage: npm run project:admit -- --project SLUG [--apply]';
const ISSUER_ACTOR_ID = 'operator:seed';

const args = process.argv.slice(2);
const projectIndex = args.indexOf('--project');
const slug = projectIndex >= 0 ? args[projectIndex + 1] : undefined;
const apply = args.includes('--apply');
if (!slug || args.some((argument, index) => argument !== '--project' && argument !== '--apply' && index !== projectIndex + 1)) throw new Error(USAGE);

const profile = ADDITIONAL_PARTICIPATION_PROFILES.find(item => item.slug === slug);
const catalog = getProject(slug);
if (!profile || !catalog) throw new Error(`${slug} is not an additional public project in this checkout.`);

const revisionContent = {
  title: catalog.title, purpose: catalog.goal, next_step: catalog.next, description: catalog.description,
  story: catalog.story, beneficiaries: catalog.beneficiaries, scope: catalog.scope,
  acceptance: catalog.acceptance, output: catalog.output,
  spending_authorized: false, execution_authorized: false,
};

const pool = new Pool({ ...postgresPoolConfigFromEnvironment(), max: 1 });
try {
  const schema = await getPostgresSchemaStatus(pool);
  if (!schema.exact) throw new Error(`The database schema does not match this checkout: ${schema.problems.join(' ')}`);
  const existing = await pool.query<{ visibility: string; created_by: string }>(
    'SELECT visibility::text, created_by FROM motive.projects WHERE slug=$1', [slug]);
  let outcome: 'already-admitted' | 'would-create' | 'created';
  if (existing.rowCount) {
    const row = existing.rows[0]!;
    if (row.visibility !== 'PUBLIC' || row.created_by !== ISSUER_ACTOR_ID) {
      throw new Error(`A ${slug} row exists but is not a public project owned by ${ISSUER_ACTOR_ID}; resolve it by hand.`);
    }
    outcome = 'already-admitted';
  } else if (!apply) outcome = 'would-create';
  else {
    await new LedgerKernel(pool).createProject({ actorId: ISSUER_ACTOR_ID, idempotencyKey: randomUUID(), slug,
      visibility: 'PUBLIC', revisionContent });
    outcome = 'created';
  }
  process.stdout.write(`${JSON.stringify({ project: slug, outcome, apply })}\n`);
} finally {
  await pool.end();
}
