'use client';

import { useRef, useState } from 'react';
import { api, ApiError, GuestSummary, Invitation, WeddingEvent } from '@/lib/api';
import { Modal } from '@/components/Modal';
import {
  admittedEvents,
  allowanceLabel,
  dangerButton,
  formatDateTime,
  guestName,
  RsvpBadge,
  StatusBadge,
} from './shared';

type Confirm = 'revoke' | 'regenerate' | null;

/**
 * One invitation: details, status actions, QR code and sharing.
 * Buttons follow the caller's permissions; the API enforces them anyway.
 */
export function InvitationPanel({
  weddingId,
  events,
  guest,
  invitation: initial,
  canRevoke,
  canShare,
  onEdit,
  onChanged,
  onClose,
}: {
  weddingId: string;
  events: WeddingEvent[];
  guest: GuestSummary;
  invitation: Invitation;
  canRevoke: boolean;
  canShare: boolean;
  onEdit: (inv: Invitation) => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [inv, setInv] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const linkRef = useRef<HTMLInputElement>(null);

  const base = `/weddings/${weddingId}/invitations/${inv.id}`;
  const revoked = inv.status === 'REVOKED';
  const admits = admittedEvents(inv, events);
  // updatedAt changes on every edit and token regeneration, so the preview reloads.
  const qrVersion = encodeURIComponent(inv.updatedAt);

  async function act(path: string, done: string, body?: unknown) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.post<Invitation>(`${base}/${path}`, body);
      setInv(updated);
      setNotice(done);
      setConfirm(null);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  /** Records the share; the link itself was already copied or opened. */
  async function recordShare(channel: 'LINK' | 'WHATSAPP' | 'TELEGRAM') {
    try {
      const updated = await api.post<Invitation>(`${base}/share`, { channel });
      setInv(updated);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not record the share.');
    }
  }

  async function copyLink() {
    if (!inv.share) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(inv.share.link);
    } catch {
      linkRef.current?.select();
      setError('Copying was blocked by the browser. The link is selected: press Ctrl+C.');
      return;
    }
    setNotice('Link copied.');
    await recordShare('LINK');
  }

  return (
    <Modal onClose={onClose} wide>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-serif text-2xl font-semibold text-ink">{inv.displayName}</h2>
            <StatusBadge status={inv.status} />
          </div>
          <p className="mt-1 text-sm text-ink/60">
            Guest: {guestName(guest)}
            {guest.phone ? ` · ${guest.phone}` : ''}
            {guest.email ? ` · ${guest.email}` : ''}
          </p>
        </div>
        <button className="text-ink/50 hover:text-ink" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>

      <div className="mt-6 grid gap-6 md:grid-cols-[1fr_220px]">
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-[120px_1fr] gap-y-2">
            <dt className="text-ink/50">Allowance</dt>
            <dd>{allowanceLabel(inv)}</dd>
            {inv.type === 'GROUP' && (
              <>
                <dt className="text-ink/50">Expected</dt>
                <dd>
                  {inv.attendeeNames.length ? inv.attendeeNames.join(', ') : 'No names given'}
                </dd>
                <dt className="text-ink/50">Rules</dt>
                <dd>
                  {inv.mainGuestMustAttend ? 'Main guest must attend' : 'Main guest optional'}
                  {' · '}
                  {inv.allowDoorAddons ? 'Names can be added at the door' : 'No door additions'}
                </dd>
              </>
            )}
            <dt className="text-ink/50">Admits to</dt>
            <dd className={admits.length ? '' : 'text-amber-700'}>
              {admits.length ? admits.map((e) => e.name).join(', ') : 'No events yet'}
            </dd>
            <dt className="text-ink/50">RSVP</dt>
            <dd>
              <RsvpBadge inv={inv} />
              {inv.rsvp?.respondedAt && (
                <span className="ml-2 text-xs text-ink/50">
                  answered {formatDateTime(inv.rsvp.respondedAt)}
                </span>
              )}
              {inv.rsvp?.status === 'CONFIRMED' && inv.rsvp.dietaryNotes && (
                <span className="mt-1 block whitespace-pre-line text-ink/70">
                  Dietary: {inv.rsvp.dietaryNotes}
                </span>
              )}
              {inv.rsvp?.status === 'CONFIRMED' && inv.rsvp.accessibility && (
                <span className="mt-1 block whitespace-pre-line text-ink/70">
                  Accessibility: {inv.rsvp.accessibility}
                </span>
              )}
            </dd>
            {inv.personalMessage && (
              <>
                <dt className="text-ink/50">Message</dt>
                <dd className="whitespace-pre-line">{inv.personalMessage}</dd>
              </>
            )}
            <dt className="text-ink/50">History</dt>
            <dd className="text-ink/70">
              Created {formatDateTime(inv.createdAt)}
              {inv.publishedAt && ` · published ${formatDateTime(inv.publishedAt)}`}
              {inv.revokedAt && ` · revoked ${formatDateTime(inv.revokedAt)}`}
              {inv.lastSharedAt &&
                ` · link shared ${inv.shareCount}×, last ${formatDateTime(inv.lastSharedAt)}`}
            </dd>
          </dl>

          {!revoked && (
            <div className="flex flex-wrap gap-2 pt-2">
              <button className="btn-outline" disabled={busy} onClick={() => onEdit(inv)}>
                Edit
              </button>
              {inv.status === 'DRAFT' ? (
                <button
                  className="btn-gold"
                  disabled={busy}
                  onClick={() => void act('publish', 'Published. You can share the link now.')}
                >
                  Publish
                </button>
              ) : (
                <button
                  className="btn-outline"
                  disabled={busy}
                  onClick={() => void act('unpublish', 'Moved back to draft.')}
                >
                  Unpublish
                </button>
              )}
              {canRevoke && (
                <>
                  <button
                    className="btn-outline"
                    disabled={busy}
                    onClick={() => setConfirm('regenerate')}
                  >
                    New link
                  </button>
                  <button className={dangerButton} disabled={busy} onClick={() => setConfirm('revoke')}>
                    Revoke
                  </button>
                </>
              )}
            </div>
          )}

          {confirm && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4">
              <p className="text-sm text-red-800">
                {confirm === 'revoke'
                  ? 'Revoke this invitation? Its link and QR code stop working for good, and it cannot be published again.'
                  : 'Create a new link? The current link and QR code stop working immediately; anyone who has them will need the new one.'}
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  className="inline-flex items-center justify-center rounded-md bg-red-600 px-4 py-2 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  disabled={busy}
                  onClick={() =>
                    void (confirm === 'revoke'
                      ? act('revoke', 'Invitation revoked.')
                      : act('regenerate-token', 'New link created. The old one no longer works.'))
                  }
                >
                  {busy ? 'Working…' : confirm === 'revoke' ? 'Revoke invitation' : 'Create new link'}
                </button>
                <button className="btn-outline" disabled={busy} onClick={() => setConfirm(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {revoked && (
            <p className="rounded-lg bg-red-50 p-3 text-red-800">
              This invitation is revoked. Its link and QR code no longer work.
            </p>
          )}

          {notice && <p className="text-sm text-green-700" role="status">{notice}</p>}
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        </div>

        {!revoked && (
          <div className="text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api${base}/qr.svg?v=${qrVersion}`}
              alt={`QR code for ${inv.displayName}`}
              className="mx-auto h-48 w-48 rounded border border-champagne/50"
            />
            <div className="mt-2 flex justify-center gap-3 text-sm">
              <a className="text-gold-dark hover:underline" href={`/api${base}/qr.png?size=1024&download=1`}>
                Download PNG
              </a>
              <a className="text-gold-dark hover:underline" href={`/api${base}/qr.svg?download=1`}>
                SVG
              </a>
            </div>
            {inv.status === 'DRAFT' && (
              <p className="mt-2 text-xs text-ink/50">Preview. Publish before sharing.</p>
            )}
          </div>
        )}
      </div>

      {inv.share && canShare && (
        <div className="mt-6 border-t border-champagne/40 pt-4">
          <h3 className="font-medium text-ink">Share</h3>
          <div className="mt-2 flex gap-2">
            <input
              ref={linkRef}
              className="input font-mono text-xs"
              value={inv.share.link}
              readOnly
              onFocus={(e) => e.target.select()}
              aria-label="Invitation link"
            />
            <button className="btn-gold shrink-0" onClick={() => void copyLink()}>
              Copy link
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              className="btn-outline"
              href={inv.share.whatsapp}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => void recordShare('WHATSAPP')}
            >
              WhatsApp
            </a>
            <a
              className="btn-outline"
              href={inv.share.telegram}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => void recordShare('TELEGRAM')}
            >
              Telegram
            </a>
          </div>
          <p className="mt-2 text-xs text-ink/50">
            WhatsApp and Telegram open with the message ready; you press send. WedLink
            records that you shared the link but cannot tell whether the guest received it.{' '}
            <a
              className="text-gold-dark hover:underline"
              href={inv.share.link}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open the guest page
            </a>{' '}
            to see what they see.
          </p>
        </div>
      )}
    </Modal>
  );
}
