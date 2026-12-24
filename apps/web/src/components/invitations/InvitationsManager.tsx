'use client';

import { useCallback, useEffect, useState } from 'react';
import { INVITATION_LIMITS } from '@wedlink/shared';
import {
  api,
  ApiError,
  GuestSummary,
  Invitation,
  InvitationList,
  WeddingEvent,
} from '@/lib/api';
import { InvitationForm } from './InvitationForm';
import { InvitationPanel } from './InvitationPanel';
import {
  admittedEvents,
  allowanceLabel,
  formatDateTime,
  guestName,
  RsvpBadge,
  StatusBadge,
} from './shared';

type StatusFilter = 'ALL' | 'NONE' | 'DRAFT' | 'PUBLISHED' | 'REVOKED';

const TABS: { key: StatusFilter; label: string; count: (c: InvitationList['counts']) => number }[] = [
  { key: 'ALL', label: 'All guests', count: (c) => c.guests },
  { key: 'NONE', label: 'Not invited', count: (c) => c.notInvited },
  { key: 'DRAFT', label: 'Draft', count: (c) => c.draft },
  { key: 'PUBLISHED', label: 'Published', count: (c) => c.published },
  { key: 'REVOKED', label: 'Revoked', count: (c) => c.revoked },
];

const PAGE_SIZE = 25;

type LoadState =
  | { kind: 'loading'; previous?: InvitationList }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; list: InvitationList };

type Dialog =
  | { kind: 'create'; guest: GuestSummary }
  | { kind: 'edit'; guest: GuestSummary; invitation: Invitation }
  | { kind: 'bulk'; guestIds: string[] }
  | { kind: 'panel'; guest: GuestSummary; invitation: Invitation }
  | null;

/**
 * Invitations page: every guest of the wedding with their invitation status,
 * filters, search, bulk create, and a panel per invitation.
 */
export function InvitationsManager({
  weddingId,
  canRevoke,
  canShare,
}: {
  weddingId: string;
  canRevoke: boolean;
  canShare: boolean;
}) {
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [events, setEvents] = useState<WeddingEvent[]>([]);
  const [eventsError, setEventsError] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Debounce typing in the search box.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(async () => {
    setState((s) => ({ kind: 'loading', previous: s.kind === 'ready' ? s.list : undefined }));
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (status !== 'ALL') params.set('status', status);
    if (search) params.set('search', search);
    try {
      const list = await api.get<InvitationList>(`/weddings/${weddingId}/invitations?${params}`);
      setState({ kind: 'ready', list });
    } catch (err) {
      setState({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Could not load invitations.',
      });
    }
  }, [weddingId, page, status, search]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    api
      .get<WeddingEvent[]>(`/weddings/${weddingId}/events`)
      .then(setEvents)
      .catch(() => setEventsError(true));
  }, [weddingId]);

  const list = state.kind === 'ready' ? state.list : state.kind === 'loading' ? state.previous : undefined;
  const pageGuestIdsWithout = (list?.data ?? []).filter((r) => !r.invitation).map((r) => r.guest.id);
  const allOnPageSelected =
    pageGuestIdsWithout.length > 0 && pageGuestIdsWithout.every((id) => selected.has(id));

  function toggle(id: string, on: boolean) {
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleAllOnPage(on: boolean) {
    setSelected((s) => {
      const next = new Set(s);
      for (const id of pageGuestIdsWithout) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function afterSave(message?: string) {
    const current = dialog;
    setDialog(null);
    setNotice(message ?? null);
    if (current?.kind === 'bulk') setSelected(new Set());
    if (current?.kind === 'create') {
      setSelected((s) => {
        const next = new Set(s);
        next.delete(current.guest.id);
        return next;
      });
    }
    await load();
    // After an edit, reopen the invitation with its saved values.
    if (current?.kind === 'edit') {
      try {
        const fresh = await api.get<Invitation>(
          `/weddings/${weddingId}/invitations/${current.invitation.id}`,
        );
        setDialog({ kind: 'panel', guest: current.guest, invitation: fresh });
      } catch {
        /* the list already shows the change */
      }
    }
  }

  const selectedCount = selected.size;

  return (
    <section className="mt-6">
      {eventsError && (
        <p className="mb-4 text-sm text-amber-700">
          Events could not be loaded, so event names are missing below.
        </p>
      )}

      <div className="flex flex-wrap gap-2" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            role="tab"
            aria-selected={status === tab.key}
            onClick={() => {
              setStatus(tab.key);
              setPage(1);
            }}
            className={`rounded-full border px-3 py-1 text-sm transition-colors ${
              status === tab.key
                ? 'border-gold bg-gold text-white'
                : 'border-champagne/60 bg-white text-ink/70 hover:border-gold'
            }`}
          >
            {tab.label}
            {list && <span className="ml-1 opacity-75">{tab.count(list.counts)}</span>}
          </button>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <input
          className="input max-w-xs"
          type="search"
          placeholder="Search guests or invitation names"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          aria-label="Search"
        />
        {selectedCount > 0 && (
          <>
            <button
              className="btn-gold"
              disabled={selectedCount > INVITATION_LIMITS.bulkGuests}
              onClick={() => setDialog({ kind: 'bulk', guestIds: [...selected] })}
            >
              Create {selectedCount} invitation{selectedCount === 1 ? '' : 's'}
            </button>
            <button className="text-sm text-ink/60 hover:underline" onClick={() => setSelected(new Set())}>
              Clear selection
            </button>
          </>
        )}
      </div>

      {notice && (
        <p className="mt-3 text-sm text-green-700" role="status">
          {notice}
        </p>
      )}

      {state.kind === 'error' && (
        <div className="card mt-4 flex items-center justify-between border-red-200">
          <p className="text-sm text-red-700">{state.message}</p>
          <button className="btn-outline" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      {state.kind === 'loading' && !list && (
        <div className="card mt-4 animate-pulse text-ink/50" aria-busy="true">
          Loading invitations…
        </div>
      )}

      {list && list.counts.guests === 0 && (
        <div className="card mt-4 text-center">
          <p className="text-ink/60">This wedding has no guests yet.</p>
          <p className="mt-1 text-sm text-ink/50">
            Add or import guests first; each guest can then get an invitation.
          </p>
        </div>
      )}

      {list && list.counts.guests > 0 && list.data.length === 0 && (
        <div className="card mt-4 text-center text-ink/60">No guests match this filter.</div>
      )}

      {list && list.data.length > 0 && (
        <div
          className={`card mt-4 overflow-x-auto p-0 ${state.kind === 'loading' ? 'opacity-60' : ''}`}
          aria-busy={state.kind === 'loading'}
        >
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-champagne/40 text-ink/60">
              <tr>
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    aria-label="Select all guests on this page without an invitation"
                    checked={allOnPageSelected}
                    disabled={pageGuestIdsWithout.length === 0}
                    onChange={(e) => toggleAllOnPage(e.target.checked)}
                  />
                </th>
                <th className="px-4 py-3 font-medium">Guest</th>
                <th className="px-4 py-3 font-medium">Invitation</th>
                <th className="px-4 py-3 font-medium">Admits to</th>
                <th className="px-4 py-3 font-medium">RSVP</th>
                <th className="px-4 py-3 font-medium">Shared</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {list.data.map(({ guest, invitation }) => (
                <tr key={guest.id} className="border-b border-champagne/20 last:border-0">
                  <td className="px-4 py-3">
                    {!invitation && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${guestName(guest)}`}
                        checked={selected.has(guest.id)}
                        onChange={(e) => toggle(guest.id, e.target.checked)}
                      />
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-ink">{guestName(guest)}</div>
                    <div className="text-xs text-ink/50">
                      {[guest.category?.name, guest.phone ?? guest.email].filter(Boolean).join(' · ')}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={invitation?.status ?? 'NONE'} />
                    {invitation && (
                      <div className="mt-1 text-xs text-ink/60">
                        {invitation.displayName !== guestName(guest) && (
                          <span className="block">{invitation.displayName}</span>
                        )}
                        {allowanceLabel(invitation)}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-ink/70">
                    {invitation
                      ? admittedEvents(invitation, events).map((e) => e.name).join(', ') || (
                          <span className="text-amber-700">No events</span>
                        )
                      : '—'}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {invitation ? <RsvpBadge inv={invitation} /> : '—'}
                  </td>
                  <td className="px-4 py-3 text-xs text-ink/60">
                    {invitation?.lastSharedAt
                      ? `${invitation.shareCount}× · ${formatDateTime(invitation.lastSharedAt)}`
                      : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {invitation ? (
                      <button
                        className="btn-outline px-3 py-1 text-sm"
                        onClick={() => setDialog({ kind: 'panel', guest, invitation })}
                      >
                        Manage
                      </button>
                    ) : (
                      <button
                        className="btn-gold px-3 py-1 text-sm"
                        onClick={() => setDialog({ kind: 'create', guest })}
                      >
                        Invite
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {list && list.pagination.pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-ink/60">
          <span>
            Page {list.pagination.page} of {list.pagination.pages} · {list.pagination.total} guests
          </span>
          <div className="flex gap-2">
            <button
              className="btn-outline px-3 py-1"
              disabled={page <= 1 || state.kind === 'loading'}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </button>
            <button
              className="btn-outline px-3 py-1"
              disabled={page >= list.pagination.pages || state.kind === 'loading'}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}

      {dialog?.kind === 'panel' && (
        <InvitationPanel
          key={dialog.invitation.id}
          weddingId={weddingId}
          events={events}
          guest={dialog.guest}
          invitation={dialog.invitation}
          canRevoke={canRevoke}
          canShare={canShare}
          onEdit={(invitation) => setDialog({ kind: 'edit', guest: dialog.guest, invitation })}
          onChanged={() => void load()}
          onClose={() => setDialog(null)}
        />
      )}

      {(dialog?.kind === 'create' || dialog?.kind === 'edit' || dialog?.kind === 'bulk') && (
        <InvitationForm
          weddingId={weddingId}
          events={events}
          mode={dialog}
          onClose={() => setDialog(null)}
          onSaved={(m) => void afterSave(m)}
        />
      )}
    </section>
  );
}
