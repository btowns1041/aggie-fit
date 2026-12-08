/**
 * Deterministic fake members for demos. Same seed → same people and QR
 * secrets on every device, so a phone's QR code scans on a separate kiosk
 * tablet even in demo mode. NOT real students; never ship this to production.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import type { Member } from './types';

const FIRST = ['Jordan', 'Taylor', 'Morgan', 'Aaliyah', 'Malik', 'Jada', 'Isaiah', 'Kennedy', 'Xavier', 'Nia', 'Elijah', 'Imani', 'Caleb', 'Zuri', 'Marcus', 'Amara', 'Darius', 'Kiara', 'Jalen', 'Destiny'];
const LAST = ['Smith', 'Brooks', 'Lee', 'Johnson', 'Williams', 'Davis', 'Harris', 'Robinson', 'Walker', 'Young', 'King', 'Wright', 'Green', 'Baker', 'Hill', 'Scott', 'Adams', 'Carter', 'Mitchell', 'Turner'];

/** mulberry32: tiny seeded PRNG */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function demoUuid(rand: () => number): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(rand() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function demoQrSecret(memberId: string): string {
  return bytesToHex(sha256(utf8ToBytes(`aggie-fit-demo:${memberId}`)));
}

export const DEMO_MEMBER_COUNT = 200;

export function buildDemoMembers(seed = 1891): Member[] {
  const rand = seededRandom(seed);
  return Array.from({ length: DEMO_MEMBER_COUNT }, (_, i) => {
    // The first three are the named demo personas; Morgan's membership is expired.
    const firstName = i < 3 ? FIRST[i] : FIRST[Math.floor(rand() * FIRST.length)];
    const lastName = i < 3 ? LAST[i] : LAST[Math.floor(rand() * LAST.length)];
    const bannerId = `950${String(100000 + i * 37).padStart(6, '0')}`;
    return {
      id: demoUuid(rand),
      bannerId,
      cardBarcode: bannerId,
      firstName,
      lastName,
      email: `${firstName[0].toLowerCase()}${lastName.toLowerCase()}${i}@aggies.ncat.edu`,
      role: 'student',
      status: i === 2 ? 'expired' : 'active',
    } satisfies Member;
  });
}
