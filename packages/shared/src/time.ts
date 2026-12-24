/**
 * Time-zone helpers shared by API and web. Event times are instants (UTC in
 * the database) but people think in the wedding's wall-clock time, so every
 * conversion between the two goes through the wedding's IANA time zone, never
 * the time zone of the browser or server. Uses only Intl (no date library).
 */

export const DEFAULT_TIME_ZONE = 'Africa/Addis_Ababa';

/** True for an IANA zone name the runtime knows, e.g. "Africa/Addis_Ababa". */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "YYYY-MM-DDTHH:mm[:ss[.sss]]" with no "Z" and no offset. */
const WALL_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/;

/** True if the string is a date-time without "Z" or a UTC offset. */
export function isWallTime(value: string): boolean {
  return WALL_TIME_RE.test(value);
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallParts(date: Date, tz: string): WallParts {
  const out: Record<string, number> = {};
  for (const p of partsFormatter(tz).formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour === 24 ? 0 : out.hour,
    minute: out.minute,
    second: out.second,
  };
}

/** Offset of `tz` from UTC at the given instant, in milliseconds. */
function offsetAt(ms: number, tz: string): number {
  const p = wallParts(new Date(ms), tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * Wall-clock time in `tz` -> the instant it denotes. "2027-01-15T16:00" in
 * Africa/Addis_Ababa is 13:00Z. Returns null for malformed input. In a DST
 * gap the time is moved forward by the gap length; in an overlap the earlier
 * instant is chosen.
 */
export function wallTimeToDate(value: string, tz: string): Date | null {
  const m = WALL_TIME_RE.exec(value);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map((v) => Number(v ?? 0));
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  // Reject dates that do not exist, e.g. February 30.
  const check = new Date(guess);
  if (check.getUTCDate() !== day || check.getUTCMonth() !== month - 1) return null;
  // Treat the wall time as UTC, then subtract the zone's offset. Near a DST
  // change the offset a day before and a day after differ, so try both.
  const DAY = 86_400_000;
  const candidates = [...new Set([offsetAt(guess - DAY, tz), offsetAt(guess + DAY, tz)])].map(
    (offset) => guess - offset,
  );
  const exact = candidates.filter((ms) => {
    const p = wallParts(new Date(ms), tz);
    return (
      p.year === year && p.month === month && p.day === day &&
      p.hour === hour && p.minute === minute && p.second === second
    );
  });
  // Overlap: both match, take the earlier. Gap: neither matches; the later
  // candidate is the requested time moved forward by the gap.
  return new Date(exact.length ? Math.min(...exact) : Math.max(...candidates));
}

/**
 * Parse a date-time from a client. Strings with "Z" or an offset are exact
 * instants. Strings without one are wall-clock time in the wedding's zone.
 * Returns null if the value cannot be parsed.
 */
export function parseInstant(value: string, tz: string): Date | null {
  if (isWallTime(value)) return wallTimeToDate(value, tz);
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Instant -> "YYYY-MM-DDTHH:mm" in `tz`, the value an <input type="datetime-local"> expects. */
export function toWallTime(instant: string | Date, tz: string): string {
  const p = wallParts(new Date(instant), tz);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** Calendar day ("YYYY-MM-DD") of an instant in `tz`. */
export function dayInZone(instant: string | Date, tz: string): string {
  return toWallTime(instant, tz).slice(0, 10);
}

/** Short zone label at that instant, e.g. "GMT+3" or "EST". */
export function zoneLabel(instant: string | Date, tz: string, locale = 'en-US'): string {
  const part = new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: 'short' })
    .formatToParts(new Date(instant))
    .find((p) => p.type === 'timeZoneName');
  return part?.value ?? tz;
}

/**
 * "Fri, January 15, 2027, 4:00 PM – 11:00 PM" in the wedding's zone. The end
 * gets its own date when it falls on another day in that zone.
 */
export function formatEventRange(
  startsAt: string | Date,
  endsAt: string | Date | null | undefined,
  tz: string,
  locale = 'en-US',
): string {
  const day = (d: string | Date) =>
    new Date(d).toLocaleDateString(locale, {
      timeZone: tz,
      weekday: 'short',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  const time = (d: string | Date) =>
    new Date(d).toLocaleTimeString(locale, { timeZone: tz, hour: 'numeric', minute: '2-digit' });
  if (!endsAt) return `${day(startsAt)}, ${time(startsAt)}`;
  return dayInZone(startsAt, tz) === dayInZone(endsAt, tz)
    ? `${day(startsAt)}, ${time(startsAt)} – ${time(endsAt)}`
    : `${day(startsAt)}, ${time(startsAt)} – ${day(endsAt)}, ${time(endsAt)}`;
}

/** A date-only value (stored as UTC midnight, like Wedding.date) as a calendar day. */
export function formatCalendarDate(value: string | Date, locale = 'en-US'): string {
  return new Date(value).toLocaleDateString(locale, {
    timeZone: 'UTC',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}
