// Strict CORS for the check-in function (S-13).
//
// The browser kiosk (Expo web) calls this function cross-origin. Only origins
// listed in the CHECKIN_ALLOWED_ORIGINS secret get CORS headers, and the
// allowed origin is echoed back exactly: never `*`, because the request
// carries the kiosk's Authorization header. Requests without an Origin header
// (the native iOS/Android kiosk) are not browser requests and pass through;
// the JWT check still applies to them.
//
// CHECKIN_ALLOWED_ORIGINS: comma-separated exact origins, e.g.
//   https://kiosk.aggiefit.example,http://localhost:8081
// Set with `npx supabase secrets set CHECKIN_ALLOWED_ORIGINS=...` (local: supabase/functions/.env).

// The headers supabase-js sends with functions.invoke(), per the Supabase CORS guide.
const ALLOWED_HEADERS = 'authorization, x-client-info, apikey, content-type';

export function parseAllowedOrigins(value: string | undefined): Set<string> {
  const origins = new Set<string>();
  for (const raw of (value ?? '').split(',')) {
    const origin = raw.trim().replace(/\/+$/, '');
    if (!origin) continue;
    // A wildcard would let any site drive a signed-in kiosk; refuse it outright.
    if (origin.includes('*')) throw new Error('CHECKIN_ALLOWED_ORIGINS must list exact origins, not wildcards');
    if (!/^https?:\/\/[^/\s]+$/.test(origin)) throw new Error(`CHECKIN_ALLOWED_ORIGINS: not an origin: ${origin}`);
    origins.add(origin);
  }
  return origins;
}

export type CorsCheck =
  | { ok: true; headers: Record<string, string> }
  | { ok: false; headers: Record<string, string> };

/** Decides CORS for one request. Always varies on Origin so caches never mix answers. */
export function checkCors(req: Request, allowed: Set<string>): CorsCheck {
  const origin = req.headers.get('Origin');
  if (origin === null) return { ok: true, headers: { Vary: 'Origin' } };
  if (!allowed.has(origin)) return { ok: false, headers: { Vary: 'Origin' } };
  return {
    ok: true,
    headers: {
      Vary: 'Origin',
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': ALLOWED_HEADERS,
      'Access-Control-Expose-Headers': 'Retry-After',
      'Access-Control-Max-Age': '600',
    },
  };
}
