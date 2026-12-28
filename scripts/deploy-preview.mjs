// Deploy command for preview builds (non-production branches) in Workers Builds.
// Gives previews their own D1 database: creates it if missing, applies
// migrations, loads sample data once, then uploads a preview version.
// The build's API token needs the "D1 Edit" permission.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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

const production = readFileSync('wrangler.jsonc', 'utf8');
const productionId = production.match(/"database_id":\s*"([^"]+)"/)?.[1];
if (!productionId) throw new Error('No database_id found in wrangler.jsonc');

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

const preview = production
  .replace(/"database_name":\s*"[^"]+"/, `"database_name": "${PREVIEW_DB}"`)
  .replace(productionId, id ?? '');
if (!id || id === productionId || preview.includes(productionId)) {
  throw new Error(`Refusing to continue: no separate database for ${PREVIEW_DB}`);
}
writeFileSync(CONFIG, preview);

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

wrangler(['versions', 'upload', '-c', CONFIG]);
