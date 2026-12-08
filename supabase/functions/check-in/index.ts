// Aggie Fit check-in Edge Function (Deno).
// Called by the front-desk kiosk. Verifies the caller is a kiosk or staff
// account, runs the same resolveScan() rules the app's tests cover, and writes
// the check-in with the service role. Returns only the member's first name.
//
// Deploy: npx supabase functions deploy check-in
import { createClient } from 'npm:@supabase/supabase-js@2';

import { isGymOpen } from '../../../src/lib/hours.ts';
import {
  describeOutcome,
  resolveScan,
  type ScanInput,
  type ScanLookup,
  type ScanMember,
} from '../../../src/lib/process-scan.ts';

const MAX_DATA_LENGTH = 256;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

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

type MemberRow = { id: string; first_name: string; status: ScanMember['status'] };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  // 1. Only signed-in kiosk or staff accounts may record check-ins.
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!jwt) return json({ error: 'unauthorized' }, 401);
  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData.user) return json({ error: 'unauthorized' }, 401);
  const { data: scanner } = await admin
    .from('members')
    .select('id, role, status')
    .eq('auth_user_id', userData.user.id)
    .maybeSingle();
  if (!scanner || scanner.status !== 'active' || !['kiosk', 'staff'].includes(scanner.role)) {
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

  // 3. Resolve with the shared rules.
  const columns = 'id, first_name, status';
  const toScanMember = (row: MemberRow | null): ScanMember | null =>
    row ? { id: row.id, firstName: row.first_name, status: row.status } : null;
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

  // 4. Write.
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
  }

  const { data: status } = await admin.from('facility_status').select('occupancy').single();
  return json(describeOutcome(resolved, status?.occupancy ?? 0));
});
