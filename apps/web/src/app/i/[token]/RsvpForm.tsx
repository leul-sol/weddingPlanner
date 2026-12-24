'use client';

import { useState } from 'react';
import { RSVP_LIMITS, formatEventRange, zoneLabel } from '@wedlink/shared';
import { api, ApiError, type PublicInvitation } from '@/lib/api';

type Answer = 'CONFIRMED' | 'DECLINED';

/**
 * RSVP for the whole invitation. The server checks the count against the
 * allowance and the deadline; the limits here only guide the guest.
 */
export function RsvpForm({ token, initial }: { token: string; initial: PublicInvitation }) {
  const [data, setData] = useState(initial);
  const { invitation, rsvp, rsvpWindow, wedding } = data;
  const answered = rsvp?.status === 'CONFIRMED' || rsvp?.status === 'DECLINED';
  const [editing, setEditing] = useState(!answered);
  const [answer, setAnswer] = useState<Answer | null>(
    answered ? (rsvp!.status as Answer) : null,
  );
  const [count, setCount] = useState(
    rsvp?.status === 'CONFIRMED' ? rsvp.confirmedCount : invitation.maxAttendees,
  );
  const [dietaryNotes, setDietary] = useState(rsvp?.dietaryNotes ?? '');
  const [accessibility, setAccessibility] = useState(rsvp?.accessibility ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const group = invitation.type === 'GROUP' && invitation.maxAttendees > 1;
  const deadline =
    rsvpWindow.deadline &&
    `${formatEventRange(rsvpWindow.deadline, null, wedding.timeZone)} (${zoneLabel(
      rsvpWindow.deadline,
      wedding.timeZone,
    )})`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!answer) {
      setError('Please choose whether you will attend.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.post<PublicInvitation>(
        `/public/rsvp/${encodeURIComponent(token)}`,
        {
          status: answer,
          ...(answer === 'CONFIRMED' ? { confirmedCount: group ? count : 1 } : {}),
          dietaryNotes: answer === 'CONFIRMED' ? dietaryNotes || null : null,
          accessibility: answer === 'CONFIRMED' ? accessibility || null : null,
        },
      );
      setData(updated);
      setEditing(false);
      setNotice(
        answer === 'CONFIRMED'
          ? 'Thank you! Your RSVP has been received.'
          : 'Thank you for letting us know.',
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send your RSVP. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card mt-8" aria-labelledby="rsvp">
      <h2 id="rsvp" className="font-serif text-2xl font-semibold text-ink">
        RSVP
      </h2>
      {deadline && rsvpWindow.open && (
        <p className="mt-1 text-sm text-ink/60">Please reply by {deadline}.</p>
      )}

      {answered && !editing && (
        <div className="mt-4">
          <p className="text-ink">
            {rsvp!.status === 'CONFIRMED'
              ? group
                ? `You're coming: ${rsvp!.confirmedCount} of ${invitation.maxAttendees} ${
                    invitation.maxAttendees === 1 ? 'person' : 'people'
                  }.`
                : "You're coming. We look forward to seeing you!"
              : "You've let us know you can't attend."}
          </p>
          {rsvp!.status === 'CONFIRMED' && (rsvp!.dietaryNotes || rsvp!.accessibility) && (
            <dl className="mt-2 grid grid-cols-[140px_1fr] gap-y-1 text-sm text-ink/70">
              {rsvp!.dietaryNotes && (
                <>
                  <dt className="text-ink/50">Dietary needs</dt>
                  <dd className="whitespace-pre-line">{rsvp!.dietaryNotes}</dd>
                </>
              )}
              {rsvp!.accessibility && (
                <>
                  <dt className="text-ink/50">Accessibility</dt>
                  <dd className="whitespace-pre-line">{rsvp!.accessibility}</dd>
                </>
              )}
            </dl>
          )}
          {rsvpWindow.open && (
            <button className="btn-outline mt-4" onClick={() => setEditing(true)}>
              Change my answer
            </button>
          )}
        </div>
      )}

      {!rsvpWindow.open && (
        <p className="mt-4 rounded-lg bg-champagne/30 p-3 text-sm text-ink/80">
          {rsvpWindow.closedReason === 'WEDDING_ENDED'
            ? 'This wedding has taken place, so RSVP is closed.'
            : 'The RSVP deadline has passed. Please contact the couple directly.'}
        </p>
      )}

      {rsvpWindow.open && editing && (
        <form onSubmit={submit} className="mt-4 space-y-4">
          <fieldset>
            <legend className="label">Will you attend?</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              <Choice
                checked={answer === 'CONFIRMED'}
                onChange={() => setAnswer('CONFIRMED')}
                label={group ? 'Yes, we will attend' : 'Yes, I will attend'}
              />
              <Choice
                checked={answer === 'DECLINED'}
                onChange={() => setAnswer('DECLINED')}
                label={group ? "Sorry, we can't make it" : "Sorry, I can't make it"}
              />
            </div>
          </fieldset>

          {answer === 'CONFIRMED' && (
            <>
              {group && (
                <div>
                  <label className="label" htmlFor="rsvp-count">
                    How many people are coming, you included?
                  </label>
                  <select
                    id="rsvp-count"
                    className="input max-w-[10rem]"
                    value={count}
                    onChange={(e) => setCount(Number(e.target.value))}
                  >
                    {Array.from({ length: invitation.maxAttendees }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-ink/50">
                    This invitation admits up to {invitation.maxAttendees} people.
                  </p>
                </div>
              )}
              <div>
                <label className="label" htmlFor="rsvp-diet">
                  Dietary needs (optional)
                </label>
                <textarea
                  id="rsvp-diet"
                  className="input"
                  rows={2}
                  maxLength={RSVP_LIMITS.dietaryNotes}
                  value={dietaryNotes}
                  onChange={(e) => setDietary(e.target.value)}
                  placeholder="e.g. vegetarian, fasting, allergies"
                />
              </div>
              <div>
                <label className="label" htmlFor="rsvp-access">
                  Accessibility needs (optional)
                </label>
                <textarea
                  id="rsvp-access"
                  className="input"
                  rows={2}
                  maxLength={RSVP_LIMITS.accessibility}
                  value={accessibility}
                  onChange={(e) => setAccessibility(e.target.value)}
                  placeholder="e.g. wheelchair access, seating near the entrance"
                />
              </div>
            </>
          )}

          <div className="flex gap-2">
            <button type="submit" className="btn-gold" disabled={saving}>
              {saving ? 'Sending…' : 'Send RSVP'}
            </button>
            {answered && (
              <button
                type="button"
                className="btn-outline"
                disabled={saving}
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}

      {notice && (
        <p className="mt-4 text-sm text-green-700" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="mt-4 text-sm text-red-600" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function Choice({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <label
      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 transition-colors ${
        checked ? 'border-gold bg-champagne/30' : 'border-champagne/60 hover:border-gold'
      }`}
    >
      <input type="radio" name="rsvp-answer" checked={checked} onChange={onChange} />
      {label}
    </label>
  );
}
