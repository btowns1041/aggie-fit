// GENERATED from src/lib/scan.ts by scripts/sync-edge-shared.mjs. Do not edit here:
// change src/lib/scan.ts, then run `node scripts/sync-edge-shared.mjs`.
/**
 * Decides what a kiosk scan is: the app's rotating QR code, or the
 * barcode printed on a physical Aggie OneCard.
 *
 * ASSUMPTION: the physical card's barcode holds a short alphanumeric ID
 * (for the demo, the 9-digit Banner ID). Confirm against a real card
 * before launch and adjust CARD_BARCODE_TYPES / CARD_VALUE_PATTERN.
 *
 * SECURITY (S-06): a card barcode is a fixed ID. It never changes, so a photo
 * or photocopy of someone's card scans exactly like the card. Unlike the app's
 * QR code it cannot be made single-use. The mitigation is human: on every
 * successful card scan the kiosk shows the member's photo large, and the desk
 * attendant compares it with the person in front of them.
 */
import { isQrToken, parseQrToken, type ParsedQrToken } from './qr-token.ts';

export const CARD_BARCODE_TYPES = ['code39', 'code128', 'codabar', 'pdf417'] as const;
export const SCANNABLE_TYPES = ['qr', ...CARD_BARCODE_TYPES] as const;

const CARD_VALUE_PATTERN = /^[A-Z0-9]{4,32}$/;

export type ClassifiedScan =
  | { kind: 'app'; token: ParsedQrToken }
  | { kind: 'card'; value: string }
  | { kind: 'unknown' };

/** Strips Code 39 start/stop asterisks and spaces, and upper-cases. */
export function normalizeCardValue(data: string): string {
  return data.trim().replace(/^\*|\*$/g, '').replace(/\s+/g, '').toUpperCase();
}

export function classifyScan(data: string, barcodeType: string): ClassifiedScan {
  if (isQrToken(data.trim())) {
    const token = parseQrToken(data);
    return token ? { kind: 'app', token } : { kind: 'unknown' };
  }
  // Physical cards may use any linear format; a plain QR that isn't ours is rejected.
  if (barcodeType === 'qr') return { kind: 'unknown' };
  const value = normalizeCardValue(data);
  return CARD_VALUE_PATTERN.test(value) ? { kind: 'card', value } : { kind: 'unknown' };
}
