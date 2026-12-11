import { resolveServiceKey } from '../../../supabase/functions/check-in/keys';

const env = (values: Record<string, string>) => (name: string) => values[name];

describe('check-in function key (G-03)', () => {
  it('uses the "default" entry of SUPABASE_SECRET_KEYS first', () => {
    expect(
      resolveServiceKey(
        env({
          SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_default', other: 'sb_secret_other' }),
          SUPABASE_SECRET_KEY: 'sb_secret_single',
          SUPABASE_SERVICE_ROLE_KEY: 'eyJ.legacy',
        }),
      ),
    ).toEqual({ key: 'sb_secret_default', source: 'SUPABASE_SECRET_KEYS' });
  });

  it('falls back to a single SUPABASE_SECRET_KEY (local CLI)', () => {
    expect(resolveServiceKey(env({ SUPABASE_SECRET_KEY: 'sb_secret_local' }))).toEqual({
      key: 'sb_secret_local',
      source: 'SUPABASE_SECRET_KEY',
    });
  });

  it('ignores the legacy service_role key unless explicitly allowed', () => {
    expect(() => resolveServiceKey(env({ SUPABASE_SERVICE_ROLE_KEY: 'eyJ.legacy' }))).toThrow(/legacy/);
    expect(
      resolveServiceKey(env({ SUPABASE_SERVICE_ROLE_KEY: 'eyJ.legacy', CHECKIN_ALLOW_LEGACY_SERVICE_ROLE: 'true' })),
    ).toEqual({ key: 'eyJ.legacy', source: 'SUPABASE_SERVICE_ROLE_KEY' });
  });

  it('fails closed with no key, bad JSON or no default entry', () => {
    expect(() => resolveServiceKey(env({}))).toThrow(/No secret API key/);
    expect(() => resolveServiceKey(env({ SUPABASE_SECRET_KEYS: 'sb_secret_x' }))).toThrow(/not valid JSON/);
    expect(() =>
      resolveServiceKey(env({ SUPABASE_SECRET_KEYS: JSON.stringify({ other: 'sb_secret_x' }), SUPABASE_SECRET_KEY: 'sb_secret_y' })),
    ).toThrow(/no "default"/);
  });
});
