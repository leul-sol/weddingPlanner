'use client';

import { useState } from 'react';
import { GUEST_FIELD_MAX } from '@wedlink/shared';
import { api, ApiError, type Guest, type GuestCategory, type GuestLanguageCode } from '@/lib/api';
import { Modal } from '@/components/Modal';

/** Add or edit one guest. Phone and email are normalized and checked by the API. */
export function GuestForm({
  weddingId,
  guest,
  categories,
  onClose,
  onSaved,
}: {
  weddingId: string;
  guest: Guest | null;
  categories: GuestCategory[];
  onClose: () => void;
  onSaved: (name: string, created: boolean) => void;
}) {
  const [firstName, setFirst] = useState(guest?.firstName ?? '');
  const [lastName, setLast] = useState(guest?.lastName ?? '');
  const [displayName, setDisplay] = useState(guest?.displayName ?? '');
  const [phone, setPhone] = useState(guest?.phone ?? '');
  const [email, setEmail] = useState(guest?.email ?? '');
  const [categoryId, setCategory] = useState(guest?.category?.id ?? '');
  const [language, setLanguage] = useState<GuestLanguageCode | ''>(guest?.language ?? '');
  const [notes, setNotes] = useState(guest?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const values = {
      firstName: firstName.trim(),
      lastName: lastName.trim() || null,
      displayName: displayName.trim() || null,
      phone: phone.trim() || null,
      email: email.trim() || null,
      categoryId: categoryId || null,
      notes: notes.trim() || null,
    };
    try {
      if (guest) {
        await api.patch(`/weddings/${weddingId}/guests/${guest.id}`, {
          ...values,
          ...(language ? { language } : {}),
        });
      } else {
        // Create does not accept nulls; leave empty fields out. No language = wedding default.
        await api.post(`/weddings/${weddingId}/guests`, {
          ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)),
          ...(language ? { language } : {}),
        });
      }
      onSaved([values.firstName, values.lastName].filter(Boolean).join(' '), !guest);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the guest.');
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <h2 className="font-serif text-xl font-semibold text-ink">{guest ? 'Edit guest' : 'Add guest'}</h2>
      <form onSubmit={submit} className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="g-first" label="First name" value={firstName} onChange={setFirst} max={GUEST_FIELD_MAX.firstName} required />
          <Field id="g-last" label="Last name" value={lastName} onChange={setLast} max={GUEST_FIELD_MAX.lastName} />
        </div>
        <Field
          id="g-display"
          label="Display name (optional)"
          hint="How the name appears on the invitation, e.g. “The Bekele family”."
          value={displayName}
          onChange={setDisplay}
          max={GUEST_FIELD_MAX.displayName}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="g-phone" label="Phone" value={phone} onChange={setPhone} max={GUEST_FIELD_MAX.phone} type="tel" placeholder="0911 22 33 44" />
          <Field id="g-email" label="Email" value={email} onChange={setEmail} max={GUEST_FIELD_MAX.email} type="email" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="g-category">Category</label>
            <select id="g-category" className="input" value={categoryId} onChange={(e) => setCategory(e.target.value)}>
              <option value="">No category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="g-language">Invitation language</label>
            <select
              id="g-language"
              className="input"
              value={language}
              onChange={(e) => setLanguage(e.target.value as GuestLanguageCode | '')}
            >
              {!guest && <option value="">Wedding default</option>}
              <option value="EN">English</option>
              <option value="AM">አማርኛ (Amharic)</option>
            </select>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="g-notes">Notes (only your team sees these)</label>
          <textarea id="g-notes" className="input" rows={2} maxLength={GUEST_FIELD_MAX.notes} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-outline" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn-gold" disabled={saving || !firstName.trim()}>
            {saving ? 'Saving…' : guest ? 'Save' : 'Add guest'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Field({
  id,
  label,
  hint,
  value,
  onChange,
  max,
  required,
  type = 'text',
  placeholder,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
  max: number;
  required?: boolean;
  type?: string;
  placeholder?: string;
}) {
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input
        id={id}
        className="input"
        type={type}
        value={value}
        maxLength={max}
        required={required}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && <p className="mt-1 text-xs text-ink/50">{hint}</p>}
    </div>
  );
}
