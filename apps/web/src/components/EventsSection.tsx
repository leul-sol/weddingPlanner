'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatEventRange, toWallTime, zoneLabel } from '@wedlink/shared';
import { api, ApiError, WeddingEvent } from '@/lib/api';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; events: WeddingEvent[] };

/**
 * Events section of the wedding dashboard: list, create, edit, delete.
 * `canManage` only hides buttons; the API enforces EVENTS_MANAGE itself.
 *
 * Times are entered and shown in the wedding's time zone, not the
 * browser's: the form sends wall-clock time without an offset and the API
 * reads it in that zone.
 */
export function EventsSection({
  weddingId,
  timeZone,
  canManage,
}: {
  weddingId: string;
  timeZone: string;
  canManage: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [editing, setEditing] = useState<WeddingEvent | 'new' | null>(null);
  const [deleting, setDeleting] = useState<WeddingEvent | null>(null);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const events = await api.get<WeddingEvent[]>(`/weddings/${weddingId}/events`);
      setState({ kind: 'ready', events });
    } catch (err) {
      setState({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Could not load events.',
      });
    }
  }, [weddingId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function afterChange() {
    setEditing(null);
    setDeleting(null);
    await load();
    router.refresh(); // refresh the dashboard's event count
  }

  return (
    <section className="mt-10">
      <div className="flex items-center justify-between">
        <h2 className="font-serif text-2xl font-semibold text-ink">Events</h2>
        {canManage && state.kind === 'ready' && (
          <button className="btn-gold" onClick={() => setEditing('new')}>
            + Add event
          </button>
        )}
      </div>

      {state.kind === 'loading' && (
        <div className="card mt-4 animate-pulse text-ink/50" aria-busy="true">
          Loading events…
        </div>
      )}

      {state.kind === 'error' && (
        <div className="card mt-4 flex items-center justify-between border-red-200">
          <p className="text-sm text-red-700">{state.message}</p>
          <button className="btn-outline" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      {state.kind === 'ready' && state.events.length === 0 && (
        <div className="card mt-4 text-center">
          <p className="text-ink/60">No events yet.</p>
          {canManage && (
            <p className="mt-1 text-sm text-ink/50">
              Add the ceremony, reception, or any other part of the day.
            </p>
          )}
        </div>
      )}

      {state.kind === 'ready' && state.events.length > 0 && (
        <ul className="mt-4 space-y-3">
          {state.events.map((ev) => (
            <li key={ev.id} className="card flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-serif text-lg font-semibold text-gold-dark">
                    {ev.name}
                  </h3>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      ev.openToAllGuests
                        ? 'bg-green-100 text-green-800'
                        : 'bg-gray-100 text-gray-700'
                    }`}
                  >
                    {ev.openToAllGuests ? 'Open to all guests' : 'Invited guests only'}
                  </span>
                </div>
                <p className="mt-1 text-sm text-ink/70">
                  {formatEventRange(ev.startsAt, ev.endsAt, timeZone)}{' '}
                  <span className="text-ink/50">({zoneLabel(ev.startsAt, timeZone)})</span>
                </p>
                {(ev.venueName || ev.venueAddress) && (
                  <p className="mt-1 text-sm text-ink/60">
                    {[ev.venueName, ev.venueAddress].filter(Boolean).join(' · ')}
                  </p>
                )}
                {ev.description && (
                  <p className="mt-2 text-sm text-ink/60">{ev.description}</p>
                )}
              </div>
              {canManage && (
                <div className="flex gap-2">
                  <button className="btn-outline" onClick={() => setEditing(ev)}>
                    Edit
                  </button>
                  <button
                    className="inline-flex items-center justify-center rounded-md border border-red-300 px-4 py-2 font-medium text-red-700 transition-colors hover:bg-red-50"
                    onClick={() => setDeleting(ev)}
                  >
                    Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <EventForm
          weddingId={weddingId}
          timeZone={timeZone}
          event={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={afterChange}
        />
      )}

      {deleting && (
        <DeleteDialog
          weddingId={weddingId}
          event={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={afterChange}
        />
      )}
    </section>
  );
}

function EventForm({
  weddingId,
  event,
  timeZone,
  onClose,
  onSaved,
}: {
  weddingId: string;
  timeZone: string;
  event: WeddingEvent | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(event?.name ?? '');
  const [startsAt, setStartsAt] = useState(event ? toWallTime(event.startsAt, timeZone) : '');
  const [endsAt, setEndsAt] = useState(event?.endsAt ? toWallTime(event.endsAt, timeZone) : '');
  const [venueName, setVenueName] = useState(event?.venueName ?? '');
  const [venueAddress, setVenueAddress] = useState(event?.venueAddress ?? '');
  const [description, setDescription] = useState(event?.description ?? '');
  const [openToAllGuests, setOpen] = useState(event?.openToAllGuests ?? false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    // Same "YYYY-MM-DDTHH:mm" format in the same zone, so string order is time order
    // (the API re-checks with real instants, which also covers DST changes).
    if (endsAt && endsAt <= startsAt) {
      setError('End time must be after the start time.');
      return;
    }
    // Wall-clock time without an offset: the API reads it in the wedding's zone.
    const body = {
      name,
      startsAt,
      endsAt: endsAt || null,
      venueName: venueName || null,
      venueAddress: venueAddress || null,
      description: description || null,
      openToAllGuests,
    };
    setSaving(true);
    try {
      if (event) {
        await api.patch(`/weddings/${weddingId}/events/${event.id}`, body);
      } else {
        // Create does not accept nulls; omit empty optional fields.
        await api.post(
          `/weddings/${weddingId}/events`,
          Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null)),
        );
      }
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the event.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <h2 className="font-serif text-xl font-semibold text-ink">
        {event ? 'Edit event' : 'Add event'}
      </h2>
      <form onSubmit={submit} className="mt-4 space-y-4">
        <div>
          <label className="label" htmlFor="ev-name">Name</label>
          <input
            id="ev-name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            placeholder="e.g. Reception"
            required
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="ev-start">Starts</label>
            <input
              id="ev-start"
              type="datetime-local"
              className="input"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="ev-end">Ends (optional)</label>
            <input
              id="ev-end"
              type="datetime-local"
              className="input"
              value={endsAt}
              min={startsAt || undefined}
              onChange={(e) => setEndsAt(e.target.value)}
            />
          </div>
          <p className="-mt-2 text-xs text-ink/50 sm:col-span-2">
            Times are in the wedding&apos;s time zone: {timeZone.replace(/_/g, ' ')} (
            {zoneLabel(new Date(), timeZone)}).
          </p>
        </div>
        <div>
          <label className="label" htmlFor="ev-venue">Venue</label>
          <input
            id="ev-venue"
            className="input"
            value={venueName}
            onChange={(e) => setVenueName(e.target.value)}
            maxLength={160}
          />
        </div>
        <div>
          <label className="label" htmlFor="ev-address">Venue address</label>
          <input
            id="ev-address"
            className="input"
            value={venueAddress}
            onChange={(e) => setVenueAddress(e.target.value)}
            maxLength={300}
          />
        </div>
        <div>
          <label className="label" htmlFor="ev-desc">Description</label>
          <textarea
            id="ev-desc"
            className="input"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
          />
        </div>
        <label className="flex items-start gap-2 text-sm text-ink/80">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={openToAllGuests}
            onChange={(e) => setOpen(e.target.checked)}
          />
          <span>
            Open to all guests
            <span className="block text-ink/50">
              Every published invitation admits to this event. Leave unticked to
              admit only invitations linked to it.
            </span>
          </span>
        </label>

        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

        <div className="flex justify-end gap-3">
          <button type="button" className="btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-gold" disabled={saving}>
            {saving ? 'Saving…' : event ? 'Save changes' : 'Add event'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteDialog({
  weddingId,
  event,
  onClose,
  onDeleted,
}: {
  weddingId: string;
  event: WeddingEvent;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api.delete(`/weddings/${weddingId}/events/${event.id}`);
      onDeleted();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete the event.');
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <h2 className="font-serif text-xl font-semibold text-ink">Delete event?</h2>
      <p className="mt-2 text-sm text-ink/70">
        <strong>{event.name}</strong> will be removed, and invitations will no
        longer list it. This cannot be undone.
      </p>
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
      <div className="mt-6 flex justify-end gap-3">
        <button type="button" className="btn-outline" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="inline-flex items-center justify-center rounded-md bg-red-600 px-4 py-2 font-medium text-white hover:bg-red-700 disabled:opacity-50"
          onClick={() => void confirm()}
          disabled={busy}
        >
          {busy ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </Modal>
  );
}

function Modal({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-6 shadow-card"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

