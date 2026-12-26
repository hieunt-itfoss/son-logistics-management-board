// Creates the D1 database behind preview URLs, fills it with sample data and
// writes wrangler.preview.jsonc. Run `npx wrangler login` first.
// Every write is aimed at the preview database; safe to run again.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ACCOUNT_ID = '85030aebc7bb8e4d79f4c1690da60cdc';
const PREVIEW_DB = 'he-thong-quan-ly-db-preview';
const CONFIG = 'wrangler.preview.jsonc';
const SEEDS = ['src/db/seed.sql', 'src/db/seed_htqlvt_sample.sql'];

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

function wrangler(args, { capture = false } = {}) {
  return execFileSync('npx', ['wrangler', ...args], {
    encoding: 'utf8',
    stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID || ACCOUNT_ID },
  });
}

function findPreviewId() {
  const list = JSON.parse(wrangler(['d1', 'list', '--json'], { capture: true }));
  return list.find((db) => db.name === PREVIEW_DB)?.uuid;
}

const production = readFileSync('wrangler.jsonc', 'utf8');
const productionId = production.match(/"database_id":\s*"([^"]+)"/)?.[1];
if (!productionId) throw new Error('No database_id found in wrangler.jsonc');

let id = findPreviewId();
if (!id) {
  wrangler(['d1', 'create', PREVIEW_DB, '--update-config=false']);
  id = findPreviewId();
}
if (!id || id === productionId) throw new Error(`Could not get a separate id for ${PREVIEW_DB}`);

const preview = production
  .replace(/"database_name":\s*"[^"]+"/, `"database_name": "${PREVIEW_DB}"`)
  .replace(productionId, id);
writeFileSync(
  CONFIG,
  `// Used only by preview builds: same Worker as wrangler.jsonc, separate database.\n${preview}`,
);

wrangler(['d1', 'migrations', 'apply', 'DB', '--remote', '-c', CONFIG]);
for (const file of SEEDS) {
  wrangler(['d1', 'execute', 'DB', '--remote', '-c', CONFIG, '--file', file, '--yes']);
}

console.log(`\nDone. Preview database id: ${id}\nSend that id (or the new ${CONFIG}) back to be committed.`);
