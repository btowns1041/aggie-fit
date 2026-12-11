// GENERATED from src/lib/qr-token.ts by scripts/sync-edge-shared.mjs. Do not edit here:
// change src/lib/qr-token.ts, then run `node scripts/sync-edge-shared.mjs`.
/**
 * Rotating, signed QR tokens for in-app check-in.
 *
 * Format: AGF1.<memberId>.<window>.<signature>
 *   - memberId: the member's internal UUID (never the Banner ID)
 *   - window:   floor(unixSeconds / 30), so the code changes every 30 s
 *   - signature: first 16 hex chars of HMAC-SHA256(secret, "<memberId>.<window>")
 *
 * A screenshot stops working after about a minute, so a member cannot
 * hand their code to someone else. On top of that the backend remembers the
 * last window it accepted per member (member_qr_secrets.last_used_window), so
 * each code is single-use: a code photographed over a shoulder and scanned
 * after its owner fails as `code_used`. A member can rotate their secret from
 * the app to invalidate every code drawn with the old one. Shared by the app (to draw the code),
 * the demo backend and the Supabase Edge Function (to verify it).
 */
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

export const QR_PREFIX = 'AGF1';
export const QR_WINDOW_SECONDS = 30;
/** How many windows either side of "now" still count, to allow for clock drift. */
export const QR_ALLOWED_SKEW = 1;

const SIGNATURE_LENGTH = 16;
const MEMBER_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const SIGNATURE_PATTERN = /^[0-9a-f]{16}$/;

export type ParsedQrToken = {
  memberId: string;
  window: number;
  signature: string;
};

export type QrVerification = 'valid' | 'expired' | 'invalid';

export function windowFor(nowMs: number): number {
  return Math.floor(nowMs / 1000 / QR_WINDOW_SECONDS);
}

export function secondsUntilRotation(nowMs: number): number {
  const elapsed = Math.floor(nowMs / 1000) % QR_WINDOW_SECONDS;
  return QR_WINDOW_SECONDS - elapsed;
}

function sign(secret: string, memberId: string, window: number): string {
  const mac = hmac(sha256, utf8ToBytes(secret), utf8ToBytes(`${memberId}.${window}`));
  return bytesToHex(mac).slice(0, SIGNATURE_LENGTH);
}

export function createQrToken(memberId: string, secret: string, nowMs: number): string {
  if (!MEMBER_ID_PATTERN.test(memberId)) throw new Error('Invalid member id');
  if (!secret) throw new Error('Missing QR secret');
  const window = windowFor(nowMs);
  return `${QR_PREFIX}.${memberId}.${window}.${sign(secret, memberId, window)}`;
}

export function isQrToken(data: string): boolean {
  return data.startsWith(`${QR_PREFIX}.`);
}

/** Returns null for anything that is not a well-formed token. Never throws. */
export function parseQrToken(data: string): ParsedQrToken | null {
  const parts = data.trim().split('.');
  if (parts.length !== 4) return null;
  const [prefix, memberId, windowText, signature] = parts;
  if (prefix !== QR_PREFIX) return null;
  if (!MEMBER_ID_PATTERN.test(memberId)) return null;
  if (!/^\d{1,12}$/.test(windowText)) return null;
  if (!SIGNATURE_PATTERN.test(signature)) return null;
  return { memberId, window: Number(windowText), signature };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function verifyQrToken(
  token: ParsedQrToken,
  secret: string,
  nowMs: number,
  allowedSkew: number = QR_ALLOWED_SKEW,
): QrVerification {
  const expected = sign(secret, token.memberId, token.window);
  if (!constantTimeEqual(expected, token.signature)) return 'invalid';
  if (Math.abs(windowFor(nowMs) - token.window) > allowedSkew) return 'expired';
  return 'valid';
}
