#!/usr/bin/env node
/**
 * Copies the scan rules from src/lib into supabase/functions/_shared/ so the
 * check-in Edge Function deploys with them (D-06).
 *
 * Why copies: Supabase documents shared function code only inside
 * supabase/functions (a folder starting with "_", e.g. _shared/). Whether
 * `supabase functions deploy` bundles relative imports from outside that
 * folder (../../../src/lib) is undocumented, and the function had never been
 * deployed, so it must not depend on that. src/lib stays the single source of
 * truth for the app and the Jest tests; the copies are generated.
 *
 * Usage: node scripts/sync-edge-shared.mjs          (write the copies)
 *        node scripts/sync-edge-shared.mjs --check  (exit 1 if they drift)
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { files } = JSON.parse(readFileSync(join(root, 'scripts/edge-shared.config.json'), 'utf8'));
const srcDir = join(root, 'src/lib');
const outDir = join(root, 'supabase/functions/_shared');

export const header = (name) =>
  `// GENERATED from src/lib/${name} by scripts/sync-edge-shared.mjs. Do not edit here:\n` +
  `// change src/lib/${name}, then run \`node scripts/sync-edge-shared.mjs\`.\n`;

const check = process.argv.includes('--check');
let drift = false;
mkdirSync(outDir, { recursive: true });
for (const name of files) {
  const expected = header(name) + readFileSync(join(srcDir, name), 'utf8');
  const target = join(outDir, name);
  const actual = existsSync(target) ? readFileSync(target, 'utf8') : null;
  if (actual === expected) continue;
  if (check) {
    console.error(`out of date: supabase/functions/_shared/${name}`);
    drift = true;
  } else {
    writeFileSync(target, expected);
    console.log(`wrote supabase/functions/_shared/${name}`);
  }
}
if (drift) {
  console.error('Run: node scripts/sync-edge-shared.mjs');
  process.exit(1);
}
