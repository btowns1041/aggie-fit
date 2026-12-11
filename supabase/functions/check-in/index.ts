// Aggie Fit check-in Edge Function (Deno).
//
// Called by the front-desk kiosk. Verifies the caller is a kiosk or staff
// account, runs the same resolveScan() rules the app's Jest tests cover, and
// writes the check-in with the service role. Returns only the member's first
// name and photo.
//
// ── Security hardening, 2026-12-10 review ────────────────────────────────
// S-03  Banner ID entry ({ type: 'manual' }) is staff-only. A kiosk account can
//       only scan app codes and cards; manual entry from any other role gets
//       403 with a "Staff only" outcome. An unknown and a malformed Banner ID
//       get the identical not_found answer, so IDs cannot be probed.
// S-04  Rate limits per scanner account, using public.rate_limit_hit() from
//       migration 20261211000000_scan_hardening.sql (service_role only):
//         checkin:scan:<scanner id>    60 per minute, every request
//         checkin:manual:<scanner id>   5 per minute, Banner ID entry
//       Over the limit → 429, a Retry-After header (the window length, an upper
//       bound) and a "Too many scans" outcome. If the limiter itself fails the
//       function fails closed with 503.
// S-05  App QR codes are single-use. resolveScan() calls consume_qr_window(),
//       which atomically records member_qr_secrets.last_used_window; a token
//       whose window is at or below it is denied as code_used.
// S-06  members.photo_url is selected and returned with the first name for
//       check-ins, check-outs and duplicates so staff can match the face. A
//       card barcode is a fixed ID that can be copied; the photo is the check.
// S-11  Secrets are rotated by public.rotate_qr_secret() (called by the app,
//       not by this function). A rotated secret fails old codes as invalid_code.
// S-13  Strict CORS (cors.ts): exact origins from CHECKIN_ALLOWED_ORIGINS,
//       OPTIONS preflight, never `*`.
// D-05  Dependencies are pinned to exact versions in deno.json. Supabase's
//       docs do not mention deno.lock for deploys; generate one with
//       `deno cache --lock=deno.lock index.ts` once Deno is available.
// D-06  The rules are imported from ../_shared/, generated copies of src/lib
//       made by scripts/sync-edge-shared.mjs. Supabase documents shared code
//       only inside supabase/functions/ (an "_"-prefixed folder); bundling of
//       imports from outside it (../../../src/lib) is undocumented, so the
//       function no longer relies on it. A Jest test fails if the copies drift.
//
// G-03  The database key is the new secret API key (sb_secret_…), not the
//       legacy service_role JWT. See keys.ts for the lookup order and the
//       opt-in legacy fallback (CHECKIN_ALLOW_LEGACY_SERVICE_ROLE=true).
//
// Secrets: SUPABASE_URL and SUPABASE_SECRET_KEYS are provided by Supabase.
// Set CHECKIN_ALLOWED_ORIGINS yourself (see cors.ts).
//
// Deploy: npx supabase functions deploy check-in
//
// UNVERIFIED: none of this has run under Deno or against Postgres yet.
import { createClient } from '@supabase/supabase-js';

import { isGymOpen } from '../_shared/hours.ts';
import {
  describeOutcome,
  MANUAL_RATE_LIMIT,
  rateLimitedOutcome,
  resolveScan,
  SCAN_RATE_LIMIT,
  staffOnlyOutcome,
  type ScanInput,
  type ScanLookup,
  type ScanMember,
  type ScanOutcome,
} from '../_shared/process-scan.ts';
import { checkCors, parseAllowedOrigins } from './cors.ts';
import { resolveServiceKey } from './keys.ts';

const MAX_DATA_LENGTH = 256;

// Read once at cold start. A bad value (e.g. "*") throws here, so the function
// refuses to boot rather than run with loose CORS.
const ALLOWED_ORIGINS = parseAllowedOrigins(Deno.env.get('CHECKIN_ALLOWED_ORIGINS'));

// Read once at cold start; throws (no key → the function refuses to boot).
const SERVICE_KEY = resolveServiceKey((name) => Deno.env.get(name));
if (SERVICE_KEY.source === 'SUPABASE_SERVICE_ROLE_KEY') {
  console.warn('check-in: using the legacy service_role key (CHECKIN_ALLOW_LEGACY_SERVICE_ROLE). Move to a secret key.');
}

function parseInput(body: unknown): ScanInput | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  if (b.type === 'manual' && typeof b.bannerId === 'string' && b.bannerId.length <= 16) {
    return { type: 'manual', bannerId: b.bannerId };
  }
  if (
    b.type === 'barcode' &&
    typeof b.data === 'string' &&
    b.data.length <= MAX_DATA_LENGTH &&
    typeof b.barcodeType === 'string' &&
    b.barcodeType.length <= 32
  ) {
    return { type: 'barcode', data: b.data, barcodeType: b.barcodeType };
  }
  return null;
}

type MemberRow = { id: string; first_name: string; status: ScanMember['status']; photo_url: string | null };

Deno.serve(async (req) => {
  // 0. CORS first, so even errors carry the right headers for allowed origins.
  const cors = checkCors(req, ALLOWED_ORIGINS);
  const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors.headers, ...extra, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });

  if (!cors.ok) return json({ error: 'origin_not_allowed' }, 403);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.headers });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST, OPTIONS' });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, SERVICE_KEY.key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Only signed-in, active kiosk or staff accounts may record check-ins.
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!jwt) return json({ error: 'unauthorized' }, 401);
  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData.user) return json({ error: 'unauthorized' }, 401);
  const { data: scanner } = await admin
    .from('members')
    .select('id, role, status')
    .eq('auth_user_id', userData.user.id)
    .maybeSingle();
  if (!scanner || scanner.status !== 'active' || !['kiosk', 'staff', 'admin'].includes(scanner.role)) {
    return json({ error: 'forbidden' }, 403);
  }

  // 2. Validate the request body.
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }
  const input = parseInput(body);
  if (!input) return json({ error: 'invalid_input' }, 400);

  const occupancy = async () => {
    const { data } = await admin.from('facility_status').select('occupancy').single();
    return data?.occupancy ?? 0;
  };

  // 3. Rate limits (S-04) and staff-only manual entry (S-03).
  //    Same order as DemoGymRepo.processScan: every scan counts, then role, then manual.
  const underLimit = async (kind: 'scan' | 'manual', rule: { limit: number; windowSeconds: number }) => {
    const { data, error } = await admin.rpc('rate_limit_hit', {
      p_key: `checkin:${kind}:${scanner.id}`,
      p_limit: rule.limit,
      p_window: `${rule.windowSeconds} seconds`,
    });
    if (error) throw new Error(`rate_limit_hit failed: ${error.message}`);
    return data === true;
  };
  const limited = async (rule: { windowSeconds: number }) =>
    json({ error: 'rate_limited', ...rateLimitedOutcome(rule.windowSeconds, await occupancy()) } satisfies ScanOutcome & { error: string }, 429, {
      'Retry-After': String(rule.windowSeconds),
    });

  try {
    if (!(await underLimit('scan', SCAN_RATE_LIMIT))) return await limited(SCAN_RATE_LIMIT);
    if (input.type === 'manual') {
      if (scanner.role !== 'staff' && scanner.role !== 'admin') return json({ error: 'staff_only', ...staffOnlyOutcome(await occupancy()) }, 403);
      if (!(await underLimit('manual', MANUAL_RATE_LIMIT))) return await limited(MANUAL_RATE_LIMIT);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return json({ error: 'unavailable' }, 503); // fail closed
  }

  // 4. Resolve with the shared rules.
  const columns = 'id, first_name, status, photo_url';
  const toScanMember = (row: MemberRow | null): ScanMember | null =>
    row ? { id: row.id, firstName: row.first_name, status: row.status, photoUrl: row.photo_url } : null;
  const memberBy = async (column: 'id' | 'card_barcode' | 'banner_id', value: string) => {
    const { data, error } = await admin.from('members').select(columns).eq(column, value).maybeSingle<MemberRow>();
    if (error) throw new Error(`member lookup failed: ${error.message}`);
    return toScanMember(data);
  };

  const lookup: ScanLookup = {
    findMemberById: (id) => memberBy('id', id),
    findMemberByCard: (value) => memberBy('card_barcode', value),
    findMemberByBannerId: (bannerId) => memberBy('banner_id', bannerId),
    getQrSecret: async (memberId) => {
      const { data, error } = await admin.from('member_qr_secrets').select('secret').eq('member_id', memberId).maybeSingle();
      if (error) throw new Error(`secret lookup failed: ${error.message}`);
      return data?.secret ?? null;
    },
    consumeQrWindow: async (memberId, window) => {
      const { data, error } = await admin.rpc('consume_qr_window', { p_member_id: memberId, p_window: window });
      if (error) throw new Error(`consume_qr_window failed: ${error.message}`);
      return data === true;
    },
    getOpenVisitStart: async (memberId) => {
      const { data, error } = await admin
        .from('check_ins')
        .select('checked_in_at')
        .eq('member_id', memberId)
        .is('checked_out_at', null)
        .maybeSingle();
      if (error) throw new Error(`visit lookup failed: ${error.message}`);
      return data ? Date.parse(data.checked_in_at) : null;
    },
  };

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  let resolved;
  try {
    resolved = await resolveScan(input, lookup, now, isGymOpen(now));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return json({ error: 'server_error' }, 500);
  }
  const { member, decision, method } = resolved;

  // 5. Write.
  if (member && decision.action === 'check_in') {
    if (decision.closeStaleVisit) {
      const { error } = await admin.rpc('refresh_occupancy');
      if (error) console.error('refresh_occupancy failed', error.message);
    }
    const { error } = await admin
      .from('check_ins')
      .insert({ member_id: member.id, method, scanned_by: scanner.id, checked_in_at: nowIso });
    if (error?.code === '23505') {
      // Another scan won the race; report it as a duplicate.
      resolved = { ...resolved, decision: { action: 'duplicate' } };
    } else if (error) {
      console.error('check-in insert failed', error.message);
      return json({ error: 'server_error' }, 500);
    }
  } else if (member && decision.action === 'check_out') {
    const { error } = await admin
      .from('check_ins')
      .update({ checked_out_at: nowIso })
      .eq('member_id', member.id)
      .is('checked_out_at', null);
    if (error) {
      console.error('check-out update failed', error.message);
      return json({ error: 'server_error' }, 500);
    }
  } else if (decision.action === 'deny') {
    // For the staff dashboard's denied-scans count (scan_denials, migration
    // 20261212010000_staff_dashboard.sql). Reason and method only, no member.
    // A failed write is logged, not shown: the student's answer is the same.
    const { error } = await admin
      .from('scan_denials')
      .insert({ reason: decision.reason, method, scanned_by: scanner.id, occurred_at: nowIso });
    if (error) console.error('scan_denials insert failed', error.message);
  }

  return json(describeOutcome(resolved, await occupancy()));
});
