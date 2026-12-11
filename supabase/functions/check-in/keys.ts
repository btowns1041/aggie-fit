// Which key the check-in function uses to talk to the database (G-03).
//
// Supabase is deprecating the legacy `service_role` JWT key in early 2027
// (https://supabase.com/docs/guides/api/api-keys). The function now uses the
// new secret key (sb_secret_…), looked up in this order:
//
//   1. SUPABASE_SECRET_KEYS: hosted projects get it by default, a JSON
//      dictionary of the project's secret keys. The "default" entry is used
//      (https://supabase.com/docs/guides/functions/secrets).
//   2. SUPABASE_SECRET_KEY: one key as a plain string. The CLI's local
//      single-key setup (https://supabase.com/docs/guides/functions/auth), or
//      set it yourself with `npx supabase secrets set` to pick a named key.
//   3. SUPABASE_SERVICE_ROLE_KEY (legacy), ONLY when
//      CHECKIN_ALLOW_LEGACY_SERVICE_ROLE=true is also set. Off by default, so
//      a project that has disabled its legacy keys can't silently fall back.
//      Use it only for a local stack that provides no secret key; remove it
//      once the project's legacy keys are disabled.
//
// No Deno APIs here, so Jest can test it (src/lib/__tests__/edge-keys.test.ts).

export type ServiceKey = { key: string; source: 'SUPABASE_SECRET_KEYS' | 'SUPABASE_SECRET_KEY' | 'SUPABASE_SERVICE_ROLE_KEY' };

type Env = (name: string) => string | undefined;

function fromDictionary(value: string | undefined): string | null {
  if (!value) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('SUPABASE_SECRET_KEYS is not valid JSON');
  }
  const key = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>).default : undefined;
  if (typeof key !== 'string' || !key) throw new Error('SUPABASE_SECRET_KEYS has no "default" key');
  return key;
}

/** Throws when no usable key is configured, so the function fails closed. */
export function resolveServiceKey(env: Env): ServiceKey {
  const dictionary = fromDictionary(env('SUPABASE_SECRET_KEYS'));
  if (dictionary) return { key: dictionary, source: 'SUPABASE_SECRET_KEYS' };

  const single = env('SUPABASE_SECRET_KEY');
  if (single) return { key: single, source: 'SUPABASE_SECRET_KEY' };

  const legacy = env('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy && env('CHECKIN_ALLOW_LEGACY_SERVICE_ROLE') === 'true') {
    return { key: legacy, source: 'SUPABASE_SERVICE_ROLE_KEY' };
  }
  throw new Error(
    legacy
      ? 'No secret API key. SUPABASE_SERVICE_ROLE_KEY is legacy and is used only with CHECKIN_ALLOW_LEGACY_SERVICE_ROLE=true'
      : 'No secret API key: set SUPABASE_SECRET_KEYS or SUPABASE_SECRET_KEY',
  );
}
