'use client';

import { useState } from 'react';
import { INVITATION_LIMITS } from '@wedlink/shared';
import { api, ApiError, GuestSummary, Invitation, InvitationType, WeddingEvent } from '@/lib/api';
import { Modal } from '@/components/Modal';
import { guestName } from './shared';

type Mode =
  | { kind: 'create'; guest: GuestSummary }
  | { kind: 'edit'; guest: GuestSummary; invitation: Invitation }
  | { kind: 'bulk'; guestIds: string[] };

/**
 * Create, edit or bulk-create invitations. The checks here only give quick
 * feedback; the API applies the same rules and is the one that counts.
 */
export function InvitationForm({
  weddingId,
  events,
  mode,
  onClose,
  onSaved,
}: {
  weddingId: string;
  events: WeddingEvent[];
  mode: Mode;
  onClose: () => void;
  onSaved: (message?: string) => void;
}) {
  const existing = mode.kind === 'edit' ? mode.invitation : null;
  const [type, setType] = useState<InvitationType>(existing?.type ?? 'INDIVIDUAL');
  const [displayName, setDisplayName] = useState(existing?.displayName ?? '');
  const [maxAttendees, setMaxAttendees] = useState(
    String(existing?.type === 'GROUP' ? existing.maxAttendees : 2),
  );
  const [names, setNames] = useState((existing?.attendeeNames ?? []).join('\n'));
  const [mainGuestMustAttend, setMainMust] = useState(existing?.mainGuestMustAttend ?? false);
  const [allowDoorAddons, setAddons] = useState(existing?.allowDoorAddons ?? false);
  // New invitations admit only to open-to-all events until more are ticked.
  const [eventIds, setEventIds] = useState<string[]>(existing?.eventIds ?? []);
  const [personalMessage, setMessage] = useState(existing?.personalMessage ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isGroup = type === 'GROUP';
  const nameList = names.split('\n').map((n) => n.trim()).filter(Boolean);

  function toggleEvent(id: string, on: boolean) {
    setEventIds((ids) => (on ? [...ids, id] : ids.filter((x) => x !== id)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const max = Number(maxAttendees);
    if (isGroup) {
      if (!Number.isInteger(max) || max < 1 || max > INVITATION_LIMITS.maxAttendees) {
        setError(`The group must admit between 1 and ${INVITATION_LIMITS.maxAttendees} people.`);
        return;
      }
      if (nameList.length > max) {
        setError(`${nameList.length} names are listed but the invitation admits only ${max}.`);
        return;
      }
    }
    if (mode.kind === 'edit' && !displayName.trim()) {
      setError('The name on the invitation is required.');
      return;
    }

    // Only events that are not open to everyone need a link.
    const linked = eventIds.filter((id) => events.some((ev) => ev.id === id && !ev.openToAllGuests));
    const shape = isGroup
      ? { type, maxAttendees: max, mainGuestMustAttend, allowDoorAddons }
      : { type };

    setSaving(true);
    try {
      if (mode.kind === 'bulk') {
        const r = await api.post<{ created: number; skipped: number }>(
          `/weddings/${weddingId}/invitations/bulk`,
          { ...shape, guestIds: mode.guestIds, eventIds: linked },
        );
        onSaved(
          `Created ${r.created} draft invitation${r.created === 1 ? '' : 's'}` +
            (r.skipped ? `; ${r.skipped} guest${r.skipped === 1 ? '' : 's'} already had one.` : '.'),
        );
      } else if (mode.kind === 'create') {
        await api.post(`/weddings/${weddingId}/invitations`, {
          ...shape,
          guestId: mode.guest.id,
          eventIds: linked,
          ...(isGroup ? { attendeeNames: nameList } : {}),
          ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
          ...(personalMessage.trim() ? { personalMessage: personalMessage.trim() } : {}),
        });
        onSaved('Draft invitation created.');
      } else {
        await api.patch(`/weddings/${weddingId}/invitations/${mode.invitation.id}`, {
          ...shape,
          displayName: displayName.trim(),
          eventIds: linked,
          ...(isGroup ? { attendeeNames: nameList } : {}),
          personalMessage: personalMessage.trim() || null,
        });
        onSaved('Invitation saved.');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the invitation.');
    } finally {
      setSaving(false);
    }
  }

  const title =
    mode.kind === 'bulk'
      ? `Create invitations for ${mode.guestIds.length} guest${mode.guestIds.length === 1 ? '' : 's'}`
      : mode.kind === 'create'
        ? `Invite ${guestName(mode.guest)}`
        : `Edit invitation · ${guestName(mode.guest)}`;

  return (
    <Modal onClose={onClose}>
      <h2 className="font-serif text-xl font-semibold text-ink">{title}</h2>
      {mode.kind === 'bulk' && (
        <p className="mt-1 text-sm text-ink/60">
          Each guest gets their own draft invitation and link with these settings, under
          their own name. Guests who already have an invitation are skipped.
        </p>
      )}

      <form onSubmit={submit} className="mt-4 space-y-4">
        <fieldset>
          <legend className="label">Type</legend>
          <div className="flex gap-4 text-sm">
            {(['INDIVIDUAL', 'GROUP'] as const).map((t) => (
              <label key={t} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="inv-type"
                  checked={type === t}
                  onChange={() => setType(t)}
                />
                {t === 'INDIVIDUAL' ? 'Individual (1 person)' : 'Group (family, couple, …)'}
              </label>
            ))}
          </div>
        </fieldset>

        {mode.kind !== 'bulk' && (
          <div>
            <label className="label" htmlFor="inv-name">Name on the invitation</label>
            <input
              id="inv-name"
              className="input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={INVITATION_LIMITS.displayName}
              placeholder={
                mode.kind === 'create'
                  ? isGroup
                    ? `e.g. The ${mode.guest.lastName ?? mode.guest.firstName} family`
                    : guestName(mode.guest)
                  : undefined
              }
              required={mode.kind === 'edit'}
            />
            {mode.kind === 'create' && (
              <p className="mt-1 text-xs text-ink/50">Leave empty to use the guest&apos;s name.</p>
            )}
          </div>
        )}

        {isGroup && (
          <div className="space-y-4 rounded-lg border border-champagne/50 p-4">
            <div>
              <label className="label" htmlFor="inv-max">People admitted (allowance)</label>
              <input
                id="inv-max"
                type="number"
                className="input w-32"
                min={1}
                max={INVITATION_LIMITS.maxAttendees}
                value={maxAttendees}
                onChange={(e) => setMaxAttendees(e.target.value)}
                required
              />
            </div>
            {mode.kind !== 'bulk' && (
              <div>
                <label className="label" htmlFor="inv-names">
                  Names of the people expected (optional, one per line)
                </label>
                <textarea
                  id="inv-names"
                  className="input"
                  rows={3}
                  value={names}
                  onChange={(e) => setNames(e.target.value)}
                />
                <p className="mt-1 text-xs text-ink/50">
                  {nameList.length} of {maxAttendees || '?'} named. Unnamed places stay open.
                </p>
              </div>
            )}
            <label className="flex items-start gap-2 text-sm text-ink/80">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={mainGuestMustAttend}
                onChange={(e) => setMainMust(e.target.checked)}
              />
              <span>The main guest must be present for the group to enter</span>
            </label>
            <label className="flex items-start gap-2 text-sm text-ink/80">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={allowDoorAddons}
                onChange={(e) => setAddons(e.target.checked)}
              />
              <span>Entrance staff may add the names of unnamed guests at the door</span>
            </label>
          </div>
        )}

        <fieldset>
          <legend className="label">Admits to</legend>
          {events.length === 0 ? (
            <p className="text-sm text-ink/50">
              This wedding has no events yet. Add them on the wedding dashboard.
            </p>
          ) : (
            <ul className="space-y-1 text-sm">
              {events.map((ev) => (
                <li key={ev.id}>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={ev.openToAllGuests || eventIds.includes(ev.id)}
                      disabled={ev.openToAllGuests}
                      onChange={(e) => toggleEvent(ev.id, e.target.checked)}
                    />
                    <span>{ev.name}</span>
                    {ev.openToAllGuests && (
                      <span className="text-xs text-ink/50">(open to all guests)</span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        {mode.kind !== 'bulk' && (
          <div>
            <label className="label" htmlFor="inv-msg">Personal message (optional)</label>
            <textarea
              id="inv-msg"
              className="input"
              rows={2}
              value={personalMessage}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={INVITATION_LIMITS.personalMessage}
            />
          </div>
        )}

        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

        <div className="flex justify-end gap-3">
          <button type="button" className="btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-gold" disabled={saving}>
            {saving
              ? 'Saving…'
              : mode.kind === 'edit'
                ? 'Save changes'
                : mode.kind === 'bulk'
                  ? 'Create drafts'
                  : 'Create draft'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
