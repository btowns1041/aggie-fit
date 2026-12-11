import { buildDemoMembers, DEMO_ID_PREFIX } from '../demo-seed';
import { isSecretKey, NCAT_EMAIL_PATTERN, resolveDataConfig, type DataEnv } from '../data-mode';

const base: DataEnv = {
  mode: undefined,
  url: undefined,
  anonKey: undefined,
  oauthProvider: undefined,
  emailOtp: undefined,
  isDev: false,
};

/** A fake JWT with the given role claim (unsigned; only the payload matters here). */
function jwt(role: string) {
  const enc = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ iss: 'supabase', role })}.signature`;
}

const live = { ...base, mode: 'supabase', url: 'https://abc.supabase.co', anonKey: 'sb_publishable_abc123' };

describe('resolveDataConfig', () => {
  it('uses demo only when explicitly asked', () => {
    expect(resolveDataConfig({ ...base, mode: 'demo' })).toEqual({ ok: true, mode: 'demo', warning: null });
    expect(resolveDataConfig({ ...base, mode: ' Demo ' })).toMatchObject({ ok: true, mode: 'demo' });
  });

  it('refuses to start a production build with no data mode', () => {
    const config = resolveDataConfig({ ...base, isDev: false });
    expect(config.ok).toBe(false);
    expect(config).toMatchObject({ problem: expect.stringContaining('no data mode') });
  });

  it('falls back to demo in development, with a visible warning', () => {
    const config = resolveDataConfig({ ...base, isDev: true });
    expect(config).toMatchObject({ ok: true, mode: 'demo', warning: expect.stringContaining('EXPO_PUBLIC_DATA_MODE') });
  });

  it('rejects unknown modes even in development', () => {
    expect(resolveDataConfig({ ...base, mode: 'prod', isDev: true }).ok).toBe(false);
  });

  it('needs a URL and key for supabase mode', () => {
    expect(resolveDataConfig({ ...live, url: undefined }).ok).toBe(false);
    expect(resolveDataConfig({ ...live, anonKey: '  ' }).ok).toBe(false);
  });

  it('accepts https, and http only for a local stack in development', () => {
    expect(resolveDataConfig(live)).toMatchObject({ ok: true, mode: 'supabase', url: 'https://abc.supabase.co' });
    expect(resolveDataConfig({ ...live, url: 'http://abc.supabase.co' }).ok).toBe(false);
    expect(resolveDataConfig({ ...live, url: 'http://127.0.0.1:54321' }).ok).toBe(false);
    expect(resolveDataConfig({ ...live, url: 'http://127.0.0.1:54321', isDev: true }).ok).toBe(true);
    expect(resolveDataConfig({ ...live, url: 'not a url' }).ok).toBe(false);
  });

  it('refuses a service-role or secret key', () => {
    expect(resolveDataConfig({ ...live, anonKey: jwt('service_role') })).toMatchObject({
      ok: false,
      problem: expect.stringContaining('secret'),
    });
    expect(resolveDataConfig({ ...live, anonKey: 'sb_secret_xyz' }).ok).toBe(false);
    expect(resolveDataConfig({ ...live, anonKey: jwt('anon') }).ok).toBe(true);
  });

  it('defaults to email codes only, and can add an OAuth provider', () => {
    expect(resolveDataConfig(live)).toMatchObject({ auth: { oauthProvider: null, emailOtp: true } });
    expect(resolveDataConfig({ ...live, oauthProvider: 'azure', emailOtp: 'false' })).toMatchObject({
      auth: { oauthProvider: 'azure', emailOtp: false },
    });
    expect(resolveDataConfig({ ...live, emailOtp: 'false' }).ok).toBe(false);
    expect(resolveDataConfig({ ...live, oauthProvider: 'https://evil' }).ok).toBe(false);
  });
});

describe('isSecretKey', () => {
  it('spots secret keys and leaves public ones alone', () => {
    expect(isSecretKey(jwt('service_role'))).toBe(true);
    expect(isSecretKey('sb_secret_abc')).toBe(true);
    expect(isSecretKey(jwt('anon'))).toBe(false);
    expect(isSecretKey('sb_publishable_abc')).toBe(false);
    expect(isSecretKey('not.a.jwt')).toBe(false);
  });
});

describe('NCAT_EMAIL_PATTERN', () => {
  it('allows only NCAT addresses', () => {
    expect(NCAT_EMAIL_PATTERN.test('jsmith@aggies.ncat.edu')).toBe(true);
    expect(NCAT_EMAIL_PATTERN.test('prof@NCAT.EDU')).toBe(true);
    expect(NCAT_EMAIL_PATTERN.test('someone@gmail.com')).toBe(false);
    expect(NCAT_EMAIL_PATTERN.test('x@ncat.edu.evil.com')).toBe(false);
    expect(NCAT_EMAIL_PATTERN.test('x@fakencat.edu')).toBe(false);
  });
});

describe('demo IDs', () => {
  it('use an obviously fake prefix that can never match a real NCAT Banner ID', () => {
    for (const m of buildDemoMembers()) {
      expect(m.bannerId.startsWith(DEMO_ID_PREFIX)).toBe(true);
      expect(m.bannerId.startsWith('950')).toBe(false);
      expect(m.cardBarcode.startsWith(DEMO_ID_PREFIX)).toBe(true);
      expect(m.bannerId).toMatch(/^\d{9}$/);
    }
  });
});
