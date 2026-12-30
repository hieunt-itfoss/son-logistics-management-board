// Preview command for Workers Builds (Worker Previews).
// Gives previews their own D1 database: creates it if missing, applies
// migrations, loads sample data once, then runs `wrangler preview`.
// The build's API token needs the "D1 Edit" permission, and SESSION_SECRET
// must be set as a secret in the Previews Base settings.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { experimental_readRawConfig } from 'wrangler';

const PRODUCTION_BRANCH = 'master';
const PREVIEW_DB = 'he-thong-quan-ly-db-preview';
const CONFIG = 'wrangler.preview.jsonc';
// seed_htqlvt_sample.sql empties the tables first, so these only ever run on a new database.
const SEEDS = ['src/db/seed.sql', 'src/db/seed_htqlvt_sample.sql'];
const SEEDED_MARKER = 'preview_seeded';

if (process.env.WORKERS_CI_BRANCH === PRODUCTION_BRANCH) {
  console.error(`This is the preview command; do not run it for ${PRODUCTION_BRANCH}.`);
  process.exit(1);
}

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

function wrangler(args, { capture = false } = {}) {
  return execFileSync('npx', ['wrangler', ...args], {
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
}

function json(args) {
  const out = wrangler(args, { capture: true });
  return JSON.parse(out.slice(out.indexOf('[')));
}

function findPreviewId() {
  return json(['d1', 'list', '--json']).find((db) => db.name === PREVIEW_DB)?.uuid;
}

const { rawConfig } = experimental_readRawConfig({ config: 'wrangler.jsonc' });
const [productionDb] = rawConfig.d1_databases ?? [];
if (!productionDb?.database_id) throw new Error('No database_id found in wrangler.jsonc');

let id;
try {
  id = findPreviewId();
  if (!id) {
    wrangler(['d1', 'create', PREVIEW_DB, '--update-config=false']);
    id = findPreviewId();
  }
} catch (error) {
  console.error('\nCould not list or create D1 databases. Check that the build API token has "D1 Edit".');
  throw error;
}

if (!id || id === productionDb.database_id) {
  throw new Error(`Refusing to continue: no separate database for ${PREVIEW_DB}`);
}
// Previews inherit nothing from the top level, so bindings and vars are repeated under `previews`.
const db = { ...productionDb, database_name: PREVIEW_DB, database_id: id };
const config = JSON.stringify(
  { ...rawConfig, d1_databases: [db], previews: { vars: rawConfig.vars, d1_databases: [db] } },
  null,
  2,
);
if (config.includes(productionDb.database_id)) {
  throw new Error('Refusing to continue: the preview config still names the production database');
}
writeFileSync(CONFIG, config);

const remoteDb = ['DB', '--remote', '-c', CONFIG];
wrangler(['d1', 'migrations', 'apply', ...remoteDb]);

const [marker] = json([
  'd1', 'execute', ...remoteDb, '--json',
  '--command', `SELECT name FROM sqlite_master WHERE name = '${SEEDED_MARKER}'`,
]);
if (marker.results.length === 0) {
  for (const file of SEEDS) {
    wrangler(['d1', 'execute', ...remoteDb, '--file', file, '--yes']);
  }
  wrangler(['d1', 'execute', ...remoteDb, '--command', `CREATE TABLE ${SEEDED_MARKER} (id INTEGER)`, '--yes']);
}

wrangler(['preview', '-c', CONFIG]);
