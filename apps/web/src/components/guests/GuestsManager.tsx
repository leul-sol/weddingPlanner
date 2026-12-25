'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  api,
  ApiError,
  type GuestCategory,
  type GuestList,
  type GuestListRow,
} from '@/lib/api';
import { Modal } from '@/components/Modal';
import { dangerButton, StatusBadge } from '@/components/invitations/shared';
import { GuestForm } from './GuestForm';
import { CategoriesDialog } from './CategoriesDialog';
import { ImportWizard } from './ImportWizard';

type Dialog =
  | { kind: 'form'; guest: GuestListRow | null }
  | { kind: 'delete'; guest: GuestListRow }
  | { kind: 'categories' }
  | { kind: 'import' }
  | null;

const SORTS = [
  ['name', 'Name'],
  ['category', 'Category'],
  ['createdAt', 'Newest first'],
] as const;

export function fullName(g: { firstName: string; lastName: string | null }) {
  return [g.firstName, g.lastName].filter(Boolean).join(' ');
}

/**
 * Guest list of one wedding: search, filter by category, sort, page; add,
 * edit, delete; categories; import and export. Buttons follow the caller's
 * permissions; the API enforces them anyway.
 */
export function GuestsManager({
  weddingId,
  weddingName,
  canManage,
  canImport,
}: {
  weddingId: string;
  weddingName: string;
  canManage: boolean;
  canImport: boolean;
}) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<(typeof SORTS)[number][0]>('name');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<GuestList | null>(null);
  const [categories, setCategories] = useState<GuestCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Debounce typing into the search box.
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '25', sort });
      if (query) params.set('search', query);
      if (category) params.set('categoryId', category);
      const [l, c] = await Promise.all([
        api.get<GuestList>(`/weddings/${weddingId}/guests?${params}`),
        api.get<GuestCategory[]>(`/weddings/${weddingId}/guest-categories`),
      ]);
      setList(l);
      setCategories(c);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load guests.');
    } finally {
      setLoading(false);
    }
  }, [weddingId, page, sort, query, category]);

  useEffect(() => {
    void load();
  }, [load]);

  async function done(message: string) {
    setDialog(null);
    setNotice(message);
    await load();
  }

  const exportUrl = (format: 'csv' | 'xlsx') => `/api/weddings/${weddingId}/guests/export?format=${format}`;

  return (
    <div className="mt-6 space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[220px] flex-1">
          <label className="label" htmlFor="guest-search">Search</label>
          <input
            id="guest-search"
            className="input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, phone or email"
          />
        </div>
        <div>
          <label className="label" htmlFor="guest-category">Category</label>
          <select
            id="guest-category"
            className="input"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.guestCount})
              </option>
            ))}
            <option value="none">No category</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="guest-sort">Sort</label>
          <select id="guest-sort" className="input" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            {SORTS.map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && (
            <button className="btn-gold" onClick={() => setDialog({ kind: 'form', guest: null })}>
              + Add guest
            </button>
          )}
          {canImport && (
            <button className="btn-outline" onClick={() => setDialog({ kind: 'import' })}>
              Import
            </button>
          )}
          <a className="btn-outline" href={exportUrl('xlsx')}>Export Excel</a>
          <a className="btn-outline" href={exportUrl('csv')}>CSV</a>
          {canManage && (
            <button className="btn-outline" onClick={() => setDialog({ kind: 'categories' })}>
              Categories
            </button>
          )}
        </div>
      </div>

      {notice && <p className="text-sm text-green-700" role="status">{notice}</p>}
      {error && (
        <div className="card flex items-center justify-between border-red-200">
          <p className="text-sm text-red-700">{error}</p>
          <button className="btn-outline" onClick={() => void load()}>Try again</button>
        </div>
      )}

      {list && list.data.length === 0 && !loading && (
        <div className="card text-center text-ink/60">
          {query || category ? 'No guests match.' : 'No guests yet. Add them one by one or import a spreadsheet.'}
        </div>
      )}

      {list && list.data.length > 0 && (
        <div className={`card overflow-x-auto p-0 ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-champagne/40 text-xs uppercase tracking-wide text-ink/50">
              <tr>
                <th className="px-4 py-3 font-medium">Guest</th>
                <th className="px-4 py-3 font-medium">Contact</th>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 font-medium">Language</th>
                <th className="px-4 py-3 font-medium">Invitation</th>
                <th className="px-4 py-3 font-medium">RSVP</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {list.data.map((g) => (
                <tr key={g.id} className="border-b border-champagne/20 last:border-0">
                  <td className="px-4 py-3">
                    <div className="font-medium text-ink">{fullName(g)}</div>
                    {g.displayName && g.displayName !== fullName(g) && (
                      <div className="text-xs text-ink/50">{g.displayName}</div>
                    )}
                    {g.notes && <div className="mt-1 max-w-xs truncate text-xs text-ink/40" title={g.notes}>{g.notes}</div>}
                  </td>
                  <td className="px-4 py-3 text-xs text-ink/70">
                    {g.phone && <div>{g.phone}</div>}
                    {g.email && <div>{g.email}</div>}
                    {!g.phone && !g.email && '—'}
                  </td>
                  <td className="px-4 py-3 text-ink/70">{g.category?.name ?? '—'}</td>
                  <td className="px-4 py-3 text-ink/70">{g.language === 'AM' ? 'አማርኛ' : 'English'}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={g.invitation?.status ?? 'NONE'} />
                    {g.invitation && (
                      <div className="mt-1 text-xs text-ink/50">
                        {g.invitation.type === 'GROUP' ? `Group of ${g.invitation.maxAttendees}` : 'Individual'}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-ink/70">
                    {g.invitation?.rsvp?.status === 'CONFIRMED'
                      ? `Coming (${g.invitation.rsvp.confirmedCount})`
                      : g.invitation?.rsvp?.status === 'DECLINED'
                        ? 'Declined'
                        : g.invitation?.status === 'PUBLISHED'
                          ? 'Pending'
                          : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    {canManage && (
                      <>
                        <button className="btn-outline px-3 py-1 text-sm" onClick={() => setDialog({ kind: 'form', guest: g })}>
                          Edit
                        </button>
                        <button
                          className="ml-2 text-sm text-red-700 hover:underline"
                          onClick={() => setDialog({ kind: 'delete', guest: g })}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {list && list.pagination.pages > 1 && (
        <div className="flex items-center justify-between text-sm text-ink/60">
          <span>
            {list.pagination.total} guests · page {list.pagination.page} of {list.pagination.pages}
          </span>
          <div className="flex gap-2">
            <button className="btn-outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <button className="btn-outline" disabled={page >= list.pagination.pages} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </div>
      )}
      {list && list.pagination.pages <= 1 && list.data.length > 0 && (
        <p className="text-sm text-ink/50">{list.pagination.total} guests</p>
      )}

      {dialog?.kind === 'form' && (
        <GuestForm
          weddingId={weddingId}
          guest={dialog.guest}
          categories={categories}
          onClose={() => setDialog(null)}
          onSaved={(name, created) => void done(created ? `${name} added.` : `${name} saved.`)}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteGuest
          weddingId={weddingId}
          guest={dialog.guest}
          onClose={() => setDialog(null)}
          onDeleted={() => void done(`${fullName(dialog.guest)} deleted.`)}
        />
      )}
      {dialog?.kind === 'categories' && (
        <CategoriesDialog
          weddingId={weddingId}
          onClose={() => {
            setDialog(null);
            void load();
          }}
        />
      )}
      {dialog?.kind === 'import' && (
        <ImportWizard
          weddingId={weddingId}
          weddingName={weddingName}
          onClose={() => {
            setDialog(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function DeleteGuest({
  weddingId,
  guest,
  onClose,
  onDeleted,
}: {
  weddingId: string;
  guest: GuestListRow;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.delete(`/weddings/${weddingId}/guests/${guest.id}`);
      onDeleted();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete the guest.');
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <h2 className="font-serif text-xl font-semibold text-ink">Delete {fullName(guest)}?</h2>
      <p className="mt-2 text-sm text-ink/70">
        {guest.invitation
          ? 'Their invitation, its link and QR code, and their RSVP are deleted too. This cannot be undone.'
          : 'This cannot be undone.'}
      </p>
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button className={dangerButton} onClick={() => void remove()} disabled={busy}>
          {busy ? 'Deleting…' : 'Delete guest'}
        </button>
      </div>
    </Modal>
  );
}
