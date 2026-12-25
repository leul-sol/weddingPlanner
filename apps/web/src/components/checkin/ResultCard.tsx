'use client';

import { useState } from 'react';
import type { CheckinOutcome, CheckinResult } from '@/lib/api';

export interface AdmitInput {
  count: number;
  names: string[];
  mainGuestPresent: boolean;
}

const LOOK: Record<CheckinOutcome, { title: string; className: string }> = {
  VALID: { title: 'Valid invitation', className: 'border-green-500 bg-green-50 text-green-900' },
  ADMITTED: { title: 'Admitted', className: 'border-green-600 bg-green-100 text-green-900' },
  ALREADY_CHECKED_IN: { title: 'Already checked in', className: 'border-amber-500 bg-amber-50 text-amber-900' },
  REJECTED_UNKNOWN: { title: 'Not valid', className: 'border-red-500 bg-red-50 text-red-900' },
  REJECTED_REVOKED: { title: 'Not valid', className: 'border-red-500 bg-red-50 text-red-900' },
  REJECTED_WRONG_WEDDING: { title: 'Wrong wedding', className: 'border-red-500 bg-red-50 text-red-900' },
  REJECTED_WRONG_EVENT: { title: 'Not invited to this event', className: 'border-red-500 bg-red-50 text-red-900' },
  REJECTED_ALLOWANCE_EXCEEDED: { title: 'Too many people', className: 'border-red-500 bg-red-50 text-red-900' },
};

/**
 * One scan result. For a VALID invitation staff choose who is entering and
 * press Admit; the server re-checks everything under a lock.
 */
export function ResultCard({
  result,
  timeZone,
  busy,
  error,
  onAdmit,
  onNext,
}: {
  result: CheckinResult;
  timeZone: string;
  busy: boolean;
  error: string | null;
  onAdmit: (input: AdmitInput) => void;
  onNext: () => void;
}) {
  const inv = result.invitation;
  const look = LOOK[result.outcome];
  const canAdmit = result.outcome === 'VALID' && inv !== null && inv.remaining > 0;
  const openSeats = inv?.attendees.filter((a) => !a.checkedIn) ?? [];

  const [seats, setSeats] = useState<Set<string>>(new Set());
  const [doorNames, setDoorNames] = useState('');
  const [count, setCount] = useState(inv?.remaining ?? 1);
  const [mainGuest, setMainGuest] = useState(false);

  const extra = doorNames
    .split(/[,\n]/)
    .map((n) => n.trim())
    .filter(Boolean);
  const named = seats.size + extra.length;
  const people = Math.max(count, named);
  const needsMainGuest = !!inv?.mainGuestMustAttend && inv.admitted === 0;
  const tooMany = inv ? people > inv.remaining : false;

  function toggleSeat(id: string, on: boolean) {
    const next = new Set(seats);
    if (on) next.add(id);
    else next.delete(id);
    setSeats(next);
  }

  return (
    <div className={`rounded-xl border-l-8 p-5 shadow-card ${look.className}`} role="status" aria-live="assertive">
      <p className="text-sm font-semibold uppercase tracking-wider">{look.title}</p>
      {inv && <h2 className="mt-1 font-serif text-2xl font-semibold text-ink">{inv.displayName}</h2>}
      {inv && inv.guestName !== inv.displayName && <p className="text-sm text-ink/70">Guest: {inv.guestName}</p>}
      <p className="mt-2">{result.message}</p>

      {inv && (
        <dl className="mt-3 grid grid-cols-[110px_1fr] gap-y-1 text-sm text-ink/80">
          <dt className="text-ink/50">Allowance</dt>
          <dd>
            {inv.type === 'GROUP' ? `Group of up to ${inv.maxAttendees}` : 'Individual (1 person)'} ·{' '}
            {inv.admitted} in, {inv.remaining} left
          </dd>
          {inv.category && (
            <>
              <dt className="text-ink/50">Category</dt>
              <dd>{inv.category}</dd>
            </>
          )}
          <dt className="text-ink/50">RSVP</dt>
          <dd>
            {inv.rsvp?.status === 'CONFIRMED'
              ? `Confirmed ${inv.rsvp.confirmedCount}`
              : inv.rsvp?.status === 'DECLINED'
                ? 'Declined'
                : 'No answer'}
          </dd>
          {(inv.attendees.some((a) => a.checkedIn) || inv.doorNames.length > 0) && (
            <>
              <dt className="text-ink/50">Already in</dt>
              <dd>
                {[...inv.attendees.filter((a) => a.checkedIn).map((a) => a.name), ...inv.doorNames].join(', ')}
              </dd>
            </>
          )}
          {result.lastCheckIn && (
            <>
              <dt className="text-ink/50">Last entry</dt>
              <dd>
                {new Date(result.lastCheckIn.at).toLocaleTimeString(undefined, {
                  timeZone,
                  hour: 'numeric',
                  minute: '2-digit',
                })}{' '}
                by {result.lastCheckIn.staffName}
              </dd>
            </>
          )}
        </dl>
      )}

      {canAdmit && inv && (
        <form
          className="mt-4 space-y-3 border-t border-black/10 pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            const chosen = inv.attendees.filter((a) => seats.has(a.id)).map((a) => a.name);
            onAdmit({ count: people, names: [...chosen, ...extra], mainGuestPresent: mainGuest });
          }}
        >
          {openSeats.length > 0 && (
            <fieldset>
              <legend className="label">Who is here? (optional)</legend>
              <div className="mt-1 flex flex-wrap gap-2">
                {openSeats.map((a) => (
                  <label key={a.id} className="flex items-center gap-2 rounded-md border border-black/10 bg-white px-3 py-1">
                    <input type="checkbox" checked={seats.has(a.id)} onChange={(e) => toggleSeat(a.id, e.target.checked)} />
                    {a.name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {inv.allowDoorAddons && inv.remaining > 0 && (
            <div>
              <label className="label" htmlFor="door-names">
                Names added at the door (optional, comma separated)
              </label>
              <input id="door-names" className="input" value={doorNames} onChange={(e) => setDoorNames(e.target.value)} />
            </div>
          )}
          {inv.remaining > 1 && (
            <div>
              <label className="label" htmlFor="admit-count">
                People entering now
              </label>
              <select
                id="admit-count"
                className="input max-w-[8rem]"
                value={people}
                onChange={(e) => setCount(Number(e.target.value))}
              >
                {Array.from({ length: inv.remaining }, (_, i) => i + 1)
                  .filter((n) => n >= named)
                  .map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
              </select>
            </div>
          )}
          {needsMainGuest && (
            <label className="flex items-center gap-2 font-medium">
              <input type="checkbox" checked={mainGuest} onChange={(e) => setMainGuest(e.target.checked)} />
              {inv.displayName} is here (required for the first entry)
            </label>
          )}
          {tooMany && <p className="text-sm text-red-700">Only {inv.remaining} can still enter.</p>}
          <div className="flex gap-2">
            <button
              type="submit"
              className="btn-gold text-lg"
              disabled={busy || tooMany || (needsMainGuest && !mainGuest)}
            >
              {busy ? 'Admitting…' : `Admit ${people}`}
            </button>
            <button type="button" className="btn-outline" disabled={busy} onClick={onNext}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {error && (
        <p className="mt-3 text-sm font-medium text-red-700" role="alert">
          {error}
        </p>
      )}

      {!canAdmit && (
        <button className="btn-gold mt-4" onClick={onNext} autoFocus>
          Next guest
        </button>
      )}
    </div>
  );
}
