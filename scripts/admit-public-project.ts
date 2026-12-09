import { Pool } from 'pg';
import { getPostgresSchemaStatus, postgresPoolConfigFromEnvironment } from '../packages/accounting/src/migrations.ts';
import { digestCanonicalJson } from '../packages/domain/src/contracts.ts';
import { ADDITIONAL_PARTICIPATION_PROFILES } from '../server/participation/profile.ts';
import { exoplanetHuntingProfile, getProject, tripleStarHuntingProfile } from '../src/lib/projects.ts';

// Registers the curated public project row an additional participation profile
// needs before the application admits it at startup, in the same shape as the
// rows already admitted: a project, its first revision, and one
// project.admitted event. It issues no key, grant, reviewer, or work order;
// the application creates its own work order and operator membership.
const USAGE = 'Usage: npm run project:admit -- --project SLUG [--apply | --print-sql]';
const ISSUER_ACTOR_ID = 'operator:seed';
const CHALLENGES: Record<string, object> = {
  'exoplanet-hunting': exoplanetHuntingProfile,
  'triple-star-hunting': tripleStarHuntingProfile,
};

const args = process.argv.slice(2);
const projectIndex = args.indexOf('--project');
const slug = projectIndex >= 0 ? args[projectIndex + 1] : undefined;
const apply = args.includes('--apply');
const printSql = args.includes('--print-sql');
if (!slug || (apply && printSql)
  || args.some((argument, index) => !['--project', '--apply', '--print-sql'].includes(argument) && index !== projectIndex + 1)) throw new Error(USAGE);

const profile = ADDITIONAL_PARTICIPATION_PROFILES.find(item => item.slug === slug);
const catalog = getProject(slug);
const challenge = CHALLENGES[slug];
if (!profile || !catalog || !challenge) throw new Error(`${slug} is not an admissible public project in this checkout.`);
if (!catalog.live) throw new Error(`${slug} is not marked live in the catalog; admit it from the release that opens it.`);

const content = {
  title: catalog.title, purpose: catalog.goal, next_step: catalog.next, stage: 'admitted',
  description: catalog.description, story: catalog.story, beneficiaries: catalog.beneficiaries,
  scope: catalog.scope, acceptance: catalog.acceptance, output: catalog.output, challenge,
  spending_authorized: false, execution_authorized: false,
};
const contentDigest = digestCanonicalJson(content);
const contentJson = JSON.stringify(content);
const quote = '$motive_admit_json$';
if (contentJson.includes(quote) || !/^[a-z0-9][a-z0-9-]{0,127}$/.test(slug)) throw new Error('The project content cannot be quoted safely.');

// One statement, so it is atomic wherever it runs. A second run fails on the unique slug.
const admissionSql = `WITH project AS (
  INSERT INTO motive.projects (id, slug, visibility, current_revision, created_by)
  VALUES (gen_random_uuid(), '${slug}', 'PUBLIC', 1, '${ISSUER_ACTOR_ID}')
  RETURNING id
), revision AS (
  INSERT INTO motive.project_revisions (id, project_id, revision, format, content, content_digest, created_by)
  SELECT gen_random_uuid(), project.id, 1, 'motive.project/0.1', ${quote}${contentJson}${quote}::jsonb, '${contentDigest}', '${ISSUER_ACTOR_ID}'
  FROM project
  RETURNING project_id
)
INSERT INTO motive.events (id, project_id, aggregate_type, aggregate_id, event_type, payload, actor_id)
SELECT gen_random_uuid(), revision.project_id, 'project', revision.project_id, 'project.admitted',
  jsonb_build_object('revision', 1, 'content_digest', '${contentDigest}'), '${ISSUER_ACTOR_ID}'
FROM revision
RETURNING project_id;`;

if (printSql) {
  process.stdout.write(`${admissionSql}\n`);
} else {
  const pool = new Pool({ ...postgresPoolConfigFromEnvironment(), max: 1 });
  try {
    const schema = await getPostgresSchemaStatus(pool);
    if (!schema.exact) throw new Error(`The database schema does not match this checkout: ${schema.problems.join(' ')}`);
    const existing = await pool.query<{ visibility: string; created_by: string }>(
      'SELECT visibility::text, created_by FROM motive.projects WHERE slug=$1', [slug]);
    let outcome: 'already-admitted' | 'would-admit' | 'admitted';
    if (existing.rowCount) {
      const row = existing.rows[0]!;
      if (row.visibility !== 'PUBLIC' || row.created_by !== ISSUER_ACTOR_ID) {
        throw new Error(`A ${slug} row exists but is not a public project owned by ${ISSUER_ACTOR_ID}; resolve it by hand.`);
      }
      outcome = 'already-admitted';
    } else if (!apply) outcome = 'would-admit';
    else {
      const admitted = await pool.query(admissionSql);
      if (admitted.rowCount !== 1) throw new Error(`Admitting ${slug} did not create exactly one project.`);
      outcome = 'admitted';
    }
    process.stdout.write(`${JSON.stringify({ project: slug, outcome, apply, contentDigest })}\n`);
  } finally {
    await pool.end();
  }
}
