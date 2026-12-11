/// <reference types="node" />
/**
 * The check-in Edge Function runs copies of the scan rules from
 * supabase/functions/_shared/ (see scripts/sync-edge-shared.mjs for why).
 * This fails when someone edits src/lib without re-running the sync, so the
 * kiosk app and the server can never run different rules.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '../../..');
const config: { files: string[] } = JSON.parse(readFileSync(join(root, 'scripts/edge-shared.config.json'), 'utf8'));

describe('supabase/functions/_shared', () => {
  it('matches src/lib (run `node scripts/sync-edge-shared.mjs` if this fails)', () => {
    expect(() =>
      execFileSync(process.execPath, [join(root, 'scripts/sync-edge-shared.mjs'), '--check'], { stdio: 'pipe' }),
    ).not.toThrow();
  });

  it('copies every local file the shared rules import', () => {
    for (const name of config.files) {
      const source = readFileSync(join(root, 'src/lib', name), 'utf8');
      for (const [, path] of source.matchAll(/from '\.\/([^']+)'/g)) expect(config.files).toContain(path);
      // Path aliases do not exist in the Deno function.
      expect(source).not.toMatch(/from '@\//);
    }
  });

  it('pins the same @noble/hashes version the app uses', () => {
    const deno = JSON.parse(readFileSync(join(root, 'supabase/functions/check-in/deno.json'), 'utf8'));
    const installed = JSON.parse(readFileSync(join(root, 'node_modules/@noble/hashes/package.json'), 'utf8')).version;
    expect(deno.imports['@noble/hashes/']).toBe(`npm:/@noble/hashes@${installed}/`);
  });
});
