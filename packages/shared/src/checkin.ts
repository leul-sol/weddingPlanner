/** Entrance check-in constants and helpers shared by API and web (spec §8). */

export const CHECKIN_LIMITS = {
  /** Shortest manual search query. */
  searchMin: 2,
  /** Most rows a manual search returns. */
  searchResults: 20,
  /** Longest name typed at the door. */
  doorName: 120,
  /** Longest scanned or pasted code accepted. */
  code: 2048,
  /** Rows in the attendance report. */
  reportRows: 500,
} as const;

/**
 * What a scan or admit attempt resulted in. VALID is a verify preview that
 * can be admitted; ADMITTED means people were let in by this request;
 * ALREADY_CHECKED_IN means the allowance for this event is used up.
 */
export type CheckinOutcome =
  | 'VALID'
  | 'ADMITTED'
  | 'ALREADY_CHECKED_IN'
  | 'REJECTED_UNKNOWN'
  | 'REJECTED_REVOKED'
  | 'REJECTED_WRONG_WEDDING'
  | 'REJECTED_WRONG_EVENT'
  | 'REJECTED_ALLOWANCE_EXCEEDED';

const TOKEN_RE = /^[A-Za-z0-9_-]{20,128}$/;

/**
 * The invitation token inside a scanned QR code. The code normally holds the
 * public URL ".../i/<token>"; a bare token (typed or from a handheld scanner)
 * is accepted too. Returns null for anything else.
 */
export function extractInvitationToken(code: string): string | null {
  const value = code.trim();
  if (!value || value.length > CHECKIN_LIMITS.code) return null;
  if (TOKEN_RE.test(value)) return value;
  let path: string;
  try {
    path = new URL(value).pathname;
  } catch {
    return null;
  }
  const m = /\/i\/([^/?#]+)\/?$/.exec(path);
  if (!m) return null;
  let token: string;
  try {
    token = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  return TOKEN_RE.test(token) ? token : null;
}
