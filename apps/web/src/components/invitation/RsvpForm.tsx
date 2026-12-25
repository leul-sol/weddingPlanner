'use client';

import { useState, type CSSProperties } from 'react';
import {
  DATE_LOCALES,
  GUEST_STRINGS,
  RSVP_LIMITS,
  fillGuestString,
  formatEventRange,
  readableOn,
  zoneLabel,
  type TemplateConfig,
  type TemplateLanguage,
} from '@wedlink/shared';
import { api, ApiError, type PublicInvitation } from '@/lib/api';

type Answer = 'CONFIRMED' | 'DECLINED';

/**
 * RSVP for the whole invitation, in the guest's language and the wedding's
 * design. The server checks the count against the allowance and the
 * deadline; the limits here only guide the guest. With `preview` nothing is
 * sent (the designer uses this).
 */
export function RsvpForm({
  token,
  initial,
  lang,
  template,
  preview = false,
}: {
  token: string;
  initial: PublicInvitation;
  lang: TemplateLanguage;
  template: TemplateConfig;
  preview?: boolean;
}) {
  const s = GUEST_STRINGS[lang];
  const [data, setData] = useState(initial);
  const { invitation, rsvp, rsvpWindow, wedding } = data;
  const answered = rsvp?.status === 'CONFIRMED' || rsvp?.status === 'DECLINED';
  const [editing, setEditing] = useState(!answered);
  const [answer, setAnswer] = useState<Answer | null>(answered ? (rsvp!.status as Answer) : null);
  const [count, setCount] = useState(
    rsvp?.status === 'CONFIRMED' ? rsvp.confirmedCount : invitation.maxAttendees,
  );
  const [dietaryNotes, setDietary] = useState(rsvp?.dietaryNotes ?? '');
  const [accessibility, setAccessibility] = useState(rsvp?.accessibility ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { palette } = template;
  const primary: CSSProperties = { background: palette.primary, color: readableOn(palette.primary) };
  const outline: CSSProperties = { borderColor: palette.primary, color: palette.primary };
  const field: CSSProperties = { borderColor: `${palette.accent}88`, color: palette.text };
  const group = invitation.type === 'GROUP' && invitation.maxAttendees > 1;
  const deadline =
    rsvpWindow.deadline &&
    `${formatEventRange(rsvpWindow.deadline, null, wedding.timeZone, DATE_LOCALES[lang].date)} (${zoneLabel(
      rsvpWindow.deadline,
      wedding.timeZone,
      DATE_LOCALES[lang].time,
    )})`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!answer) {
      setError(s.chooseAnswer);
      return;
    }
    setError(null);
    setNotice(null);
    if (preview) {
      setNotice(s.previewOnly);
      return;
    }
    setSaving(true);
    try {
      const updated = await api.post<PublicInvitation>(`/public/rsvp/${encodeURIComponent(token)}`, {
        status: answer,
        ...(answer === 'CONFIRMED' ? { confirmedCount: group ? count : 1 } : {}),
        dietaryNotes: answer === 'CONFIRMED' ? dietaryNotes || null : null,
        accessibility: answer === 'CONFIRMED' ? accessibility || null : null,
      });
      setData(updated);
      setEditing(false);
      setNotice(answer === 'CONFIRMED' ? s.thanksYes : s.thanksNo);
    } catch (err) {
      // Server messages are in English; the deadline case has its own text.
      setError(
        err instanceof ApiError && err.status === 409
          ? s.closedDeadline
          : err instanceof ApiError && err.status === 400
            ? err.message
            : s.sendFailed,
      );
    } finally {
      setSaving(false);
    }
  }

  const btn = 'inline-flex items-center justify-center rounded-md px-4 py-2 font-medium disabled:opacity-50';

  return (
    <div>
      {deadline && rsvpWindow.open && (
        <p className="mt-1 text-sm opacity-70">{fillGuestString(s.replyBy, { date: deadline })}</p>
      )}

      {answered && !editing && (
        <div className="mt-4">
          <p>
            {rsvp!.status === 'CONFIRMED'
              ? group
                ? fillGuestString(s.comingGroup, { n: rsvp!.confirmedCount, max: invitation.maxAttendees })
                : s.comingSingle
              : s.declined}
          </p>
          {rsvp!.status === 'CONFIRMED' && (rsvp!.dietaryNotes || rsvp!.accessibility) && (
            <dl className="mt-2 grid grid-cols-[140px_1fr] gap-y-1 text-sm opacity-80">
              {rsvp!.dietaryNotes && (
                <>
                  <dt className="opacity-60">{s.dietaryShown}</dt>
                  <dd className="whitespace-pre-line">{rsvp!.dietaryNotes}</dd>
                </>
              )}
              {rsvp!.accessibility && (
                <>
                  <dt className="opacity-60">{s.accessibilityShown}</dt>
                  <dd className="whitespace-pre-line">{rsvp!.accessibility}</dd>
                </>
              )}
            </dl>
          )}
          {rsvpWindow.open && (
            <button className={`${btn} mt-4 border`} style={outline} onClick={() => setEditing(true)}>
              {s.change}
            </button>
          )}
        </div>
      )}

      {!rsvpWindow.open && (
        <p className="mt-4 rounded-lg p-3 text-sm" style={{ background: `${palette.accent}22` }}>
          {rsvpWindow.closedReason === 'WEDDING_ENDED' ? s.closedEnded : s.closedDeadline}
        </p>
      )}

      {rsvpWindow.open && editing && (
        <form onSubmit={submit} className="mt-4 space-y-4">
          <fieldset>
            <legend className="mb-1 block text-sm font-medium opacity-80">{s.willAttend}</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              <Choice
                checked={answer === 'CONFIRMED'}
                onChange={() => setAnswer('CONFIRMED')}
                label={group ? s.yesGroup : s.yesSingle}
                color={palette.accent}
              />
              <Choice
                checked={answer === 'DECLINED'}
                onChange={() => setAnswer('DECLINED')}
                label={group ? s.noGroup : s.noSingle}
                color={palette.accent}
              />
            </div>
          </fieldset>

          {answer === 'CONFIRMED' && (
            <>
              {group && (
                <div>
                  <label className="mb-1 block text-sm font-medium opacity-80" htmlFor="rsvp-count">
                    {s.howMany}
                  </label>
                  <select
                    id="rsvp-count"
                    className="w-full max-w-[10rem] rounded-md border bg-white px-3 py-2"
                    style={field}
                    value={count}
                    onChange={(e) => setCount(Number(e.target.value))}
                  >
                    {Array.from({ length: invitation.maxAttendees }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs opacity-60">
                    {fillGuestString(s.admitsUpTo, { n: invitation.maxAttendees })}
                  </p>
                </div>
              )}
              <div>
                <label className="mb-1 block text-sm font-medium opacity-80" htmlFor="rsvp-diet">
                  {s.dietary}
                </label>
                <textarea
                  id="rsvp-diet"
                  className="w-full rounded-md border bg-white px-3 py-2"
                  style={field}
                  rows={2}
                  maxLength={RSVP_LIMITS.dietaryNotes}
                  value={dietaryNotes}
                  onChange={(e) => setDietary(e.target.value)}
                  placeholder={s.dietaryPlaceholder}
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium opacity-80" htmlFor="rsvp-access">
                  {s.accessibility}
                </label>
                <textarea
                  id="rsvp-access"
                  className="w-full rounded-md border bg-white px-3 py-2"
                  style={field}
                  rows={2}
                  maxLength={RSVP_LIMITS.accessibility}
                  value={accessibility}
                  onChange={(e) => setAccessibility(e.target.value)}
                  placeholder={s.accessibilityPlaceholder}
                />
              </div>
            </>
          )}

          <div className="flex gap-2">
            <button type="submit" className={btn} style={primary} disabled={saving}>
              {saving ? s.sending : s.send}
            </button>
            {answered && (
              <button
                type="button"
                className={`${btn} border`}
                style={outline}
                disabled={saving}
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
              >
                {s.cancel}
              </button>
            )}
          </div>
        </form>
      )}

      {notice && (
        <p className="mt-4 text-sm font-medium" style={{ color: palette.primary }} role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="mt-4 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function Choice({
  checked,
  onChange,
  label,
  color,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  color: string;
}) {
  return (
    <label
      className="flex cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 transition-colors"
      style={{ borderColor: checked ? color : `${color}66`, background: checked ? `${color}1F` : undefined }}
    >
      <input type="radio" name="rsvp-answer" checked={checked} onChange={onChange} />
      {label}
    </label>
  );
}
