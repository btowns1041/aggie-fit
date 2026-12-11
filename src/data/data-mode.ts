/**
 * Which backend the app talks to. This is the ONLY place that reads the
 * data-mode environment variables, so there is one rule for every screen:
 *
 * - `demo` only when EXPO_PUBLIC_DATA_MODE is explicitly `demo`.
 * - `supabase` needs a URL and the public anon / publishable key.
 * - Missing in a production build → configuration error, never demo.
 * - Missing in development → demo, with a visible warning (see `warning`).
 */

export type DataMode = 'demo' | 'supabase';

/** Sign-in methods the sign-in screen offers in Supabase mode. */
export type AuthConfig = {
  /** Supabase OAuth provider name (e.g. `azure`), or null for none. */
  oauthProvider: string | null;
  /** Email one-time code, restricted to NCAT addresses. */
  emailOtp: boolean;
};

export type DataConfig =
  | { ok: true; mode: 'demo'; warning: string | null }
  | { ok: true; mode: 'supabase'; url: string; anonKey: string; auth: AuthConfig; warning: null }
  | { ok: false; problem: string; fix: string };

export type DataEnv = {
  mode: string | undefined;
  url: string | undefined;
  anonKey: string | undefined;
  oauthProvider: string | undefined;
  emailOtp: string | undefined;
  /** true in a development build (`__DEV__`). */
  isDev: boolean;
};

/**
 * Reads the environment. Expo only inlines EXPO_PUBLIC_ variables written as
 * `process.env.EXPO_PUBLIC_X` (dot notation), so keep each one spelled out.
 */
export function readDataEnv(): DataEnv {
  return {
    mode: process.env.EXPO_PUBLIC_DATA_MODE,
    url: process.env.EXPO_PUBLIC_SUPABASE_URL,
    anonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    oauthProvider: process.env.EXPO_PUBLIC_AUTH_OAUTH_PROVIDER,
    emailOtp: process.env.EXPO_PUBLIC_AUTH_EMAIL_OTP,
    isDev: typeof __DEV__ !== 'undefined' && __DEV__,
  };
}

const OAUTH_PROVIDER_PATTERN = /^[a-z_]{2,32}$/;

/** Decodes a JWT payload without verifying it, only to spot a service-role key. */
function jwtRole(key: string): string | null {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(globalThis.atob(padded)) as { role?: unknown };
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

/**
 * The key ships inside the app, so it must be the public one. A secret key
 * would let anyone with the app bypass row-level security.
 */
export function isSecretKey(key: string): boolean {
  return key.startsWith('sb_secret_') || jwtRole(key) === 'service_role';
}

function isAllowedUrl(raw: string, isDev: boolean): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  // Plain http only for a local Supabase stack while developing.
  const host = url.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || /^10\.|^192\.168\./.test(host);
  return isDev && url.protocol === 'http:' && local;
}

export function resolveDataConfig(env: DataEnv): DataConfig {
  const mode = env.mode?.trim().toLowerCase() || undefined;

  if (mode === undefined) {
    if (env.isDev) {
      return {
        ok: true,
        mode: 'demo',
        warning:
          'EXPO_PUBLIC_DATA_MODE isn’t set, so this development build uses demo data. A production build refuses to start like this.',
      };
    }
    return {
      ok: false,
      problem: 'This build has no data mode.',
      fix: 'Set EXPO_PUBLIC_DATA_MODE to “supabase” (or “demo” for a pitch build) and rebuild.',
    };
  }

  if (mode === 'demo') return { ok: true, mode: 'demo', warning: null };

  if (mode !== 'supabase') {
    return {
      ok: false,
      problem: `Unknown data mode “${env.mode}”.`,
      fix: 'EXPO_PUBLIC_DATA_MODE must be “demo” or “supabase”.',
    };
  }

  const url = env.url?.trim() ?? '';
  const anonKey = env.anonKey?.trim() ?? '';
  if (!url || !anonKey) {
    return {
      ok: false,
      problem: 'Supabase mode is missing its project settings.',
      fix: 'Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY (see .env.example).',
    };
  }
  if (!isAllowedUrl(url, env.isDev)) {
    return {
      ok: false,
      problem: 'EXPO_PUBLIC_SUPABASE_URL isn’t a valid https URL.',
      fix: 'Use the Project URL from Supabase → Project Settings → API (https://<ref>.supabase.co).',
    };
  }
  if (isSecretKey(anonKey)) {
    return {
      ok: false,
      problem: 'EXPO_PUBLIC_SUPABASE_ANON_KEY is a secret (service-role) key.',
      fix: 'Use the anon / publishable key. Rotate the secret key now: anything in an EXPO_PUBLIC_ variable ships inside the app.',
    };
  }

  const provider = env.oauthProvider?.trim().toLowerCase() ?? '';
  if (provider && !OAUTH_PROVIDER_PATTERN.test(provider)) {
    return {
      ok: false,
      problem: `Unknown sign-in provider “${env.oauthProvider}”.`,
      fix: 'EXPO_PUBLIC_AUTH_OAUTH_PROVIDER must be a Supabase provider name such as “azure”, or empty.',
    };
  }
  const emailOtp = (env.emailOtp?.trim().toLowerCase() || 'true') !== 'false';
  if (!provider && !emailOtp) {
    return {
      ok: false,
      problem: 'No sign-in method is turned on.',
      fix: 'Set EXPO_PUBLIC_AUTH_OAUTH_PROVIDER=azure and/or EXPO_PUBLIC_AUTH_EMAIL_OTP=true.',
    };
  }

  return {
    ok: true,
    mode: 'supabase',
    url,
    anonKey,
    auth: { oauthProvider: provider || null, emailOtp },
    warning: null,
  };
}

/** Email addresses that may request a one-time code. The database checks again. */
export const NCAT_EMAIL_PATTERN = /^[^\s@]+@(aggies\.)?ncat\.edu$/i;
