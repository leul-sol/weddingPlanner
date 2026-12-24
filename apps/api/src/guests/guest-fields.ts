import { GUEST_FIELD_MAX, GuestLanguage } from '@wedlink/shared';
import type { Prisma } from '@prisma/client';

/**
 * Normalization and validation rules for guest fields. Manual entry and the
 * spreadsheet import both use these, so a phone typed as "091 122-3344" and
 * imported as "0911223344" are recognized as the same number.
 */

/**
 * Remove spaces and separators; "00" international prefix becomes "+".
 * Returns null for empty input. Does not validate.
 *
 * Note: local and international forms of the same number ("0911..." and
 * "+251911...") are NOT treated as equal; that needs a country rule.
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const t = raw.trim().replace(/^00/, '+').replace(/[\s().\-/]/g, '');
  return t === '' ? null : t;
}

export function isValidPhone(normalized: string): boolean {
  return /^\+?\d{7,15}$/.test(normalized);
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const t = raw.trim().toLowerCase();
  return t === '' ? null : t;
}

/** Deliberately simple: one "@", no spaces, a dot in the domain. */
export function isValidEmail(normalized: string): boolean {
  return (
    normalized.length <= GUEST_FIELD_MAX.email &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
  );
}

/** Accepts EN/AM codes and the language names in English or Amharic. */
export function parseLanguage(raw: string): GuestLanguage | null | 'invalid' {
  const t = raw.trim().toLowerCase();
  if (t === '') return null;
  if (['en', 'eng', 'english', 'እንግሊዝኛ'].includes(t)) return GuestLanguage.EN;
  if (['am', 'amh', 'amharic', 'አማርኛ'].includes(t)) return GuestLanguage.AM;
  return 'invalid';
}

/** Trim; empty string becomes null. */
export function clean(v: string | null | undefined): string | null {
  if (v === undefined || v === null) return null;
  const t = v.trim();
  return t === '' ? null : t;
}

/**
 * Serialize guest writes per wedding. Held until the transaction ends, so two
 * concurrent creates/imports cannot both pass the duplicate check. The first
 * key namespaces the lock to guests.
 */
export async function lockWeddingGuests(
  tx: Prisma.TransactionClient,
  weddingId: string,
): Promise<void> {
  // $executeRaw, not $queryRaw: pg_advisory_xact_lock returns void, which
  // Prisma cannot deserialize.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(7201, hashtext(${weddingId}))`;
}

export interface DuplicateMatch {
  guestId: string;
  name: string;
  field: 'phone' | 'email';
}

/**
 * Find existing guests of THIS wedding sharing a phone or email with the given
 * values. Values must already be normalized.
 */
export async function findExistingDuplicates(
  db: Prisma.TransactionClient,
  weddingId: string,
  phones: string[],
  emails: string[],
  excludeGuestId?: string,
): Promise<{ byPhone: Map<string, DuplicateMatch>; byEmail: Map<string, DuplicateMatch> }> {
  const byPhone = new Map<string, DuplicateMatch>();
  const byEmail = new Map<string, DuplicateMatch>();
  if (phones.length === 0 && emails.length === 0) return { byPhone, byEmail };

  const or: Prisma.GuestWhereInput[] = [];
  if (phones.length) or.push({ phone: { in: phones } });
  if (emails.length) or.push({ email: { in: emails } });

  const rows = await db.guest.findMany({
    where: {
      weddingId,
      OR: or,
      ...(excludeGuestId ? { NOT: { id: excludeGuestId } } : {}),
    },
    select: { id: true, firstName: true, lastName: true, phone: true, email: true },
  });
  for (const g of rows) {
    const name = [g.firstName, g.lastName].filter(Boolean).join(' ');
    if (g.phone && !byPhone.has(g.phone)) {
      byPhone.set(g.phone, { guestId: g.id, name, field: 'phone' });
    }
    if (g.email && !byEmail.has(g.email)) {
      byEmail.set(g.email, { guestId: g.id, name, field: 'email' });
    }
  }
  return { byPhone, byEmail };
}
