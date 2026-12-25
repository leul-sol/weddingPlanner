'use client';

import { useCallback, useEffect, useState } from 'react';
import { GUEST_FIELD_MAX } from '@wedlink/shared';
import { api, ApiError, type GuestCategory } from '@/lib/api';
import { Modal } from '@/components/Modal';

/** Add, rename and delete this wedding's guest categories. */
export function CategoriesDialog({ weddingId, onClose }: { weddingId: string; onClose: () => void }) {
  const base = `/weddings/${weddingId}/guest-categories`;
  const [items, setItems] = useState<GuestCategory[] | null>(null);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await api.get<GuestCategory[]>(base));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load categories.');
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      await load();
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <h2 className="font-serif text-xl font-semibold text-ink">Guest categories</h2>
      <form
        className="mt-4 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => api.post(base, { name }))) setName('');
        }}
      >
        <input
          className="input"
          value={name}
          maxLength={GUEST_FIELD_MAX.categoryName}
          onChange={(e) => setName(e.target.value)}
          placeholder="New category, e.g. Bride's side"
          aria-label="New category name"
        />
        <button className="btn-gold shrink-0" disabled={busy || !name.trim()}>Add</button>
      </form>
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}

      <ul className="mt-4 divide-y divide-champagne/30">
        {items?.map((c) => (
          <li key={c.id} className="flex items-center gap-2 py-2">
            {editing?.id === c.id ? (
              <form
                className="flex flex-1 gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await run(() => api.patch(`${base}/${c.id}`, { name: editing.name }))) setEditing(null);
                }}
              >
                <input
                  className="input"
                  value={editing.name}
                  maxLength={GUEST_FIELD_MAX.categoryName}
                  onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                  aria-label="Category name"
                  autoFocus
                />
                <button className="btn-gold shrink-0" disabled={busy || !editing.name.trim()}>Save</button>
                <button type="button" className="btn-outline shrink-0" onClick={() => setEditing(null)}>Cancel</button>
              </form>
            ) : deleting === c.id ? (
              <div className="flex flex-1 flex-wrap items-center gap-2 text-sm">
                <span className="flex-1">
                  Delete “{c.name}”?{c.guestCount > 0 && ` Its ${c.guestCount} guests stay, without a category.`}
                </span>
                <button
                  className="rounded-md bg-red-600 px-3 py-1 text-white hover:bg-red-700 disabled:opacity-50"
                  disabled={busy}
                  onClick={async () => {
                    if (await run(() => api.delete(`${base}/${c.id}`))) setDeleting(null);
                  }}
                >
                  Delete
                </button>
                <button className="btn-outline px-3 py-1" onClick={() => setDeleting(null)}>Keep</button>
              </div>
            ) : (
              <>
                <span className="flex-1 text-ink">{c.name}</span>
                <span className="text-xs text-ink/50">{c.guestCount} guests</span>
                <button className="text-sm text-gold-dark hover:underline" onClick={() => setEditing({ id: c.id, name: c.name })}>
                  Rename
                </button>
                <button className="text-sm text-red-700 hover:underline" onClick={() => setDeleting(c.id)}>
                  Delete
                </button>
              </>
            )}
          </li>
        ))}
        {items?.length === 0 && <li className="py-2 text-sm text-ink/60">No categories yet.</li>}
      </ul>
      <div className="mt-4 flex justify-end">
        <button className="btn-outline" onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
}
