import type { GuestSummary, Invitation, InvitationStatus, WeddingEvent } from '@/lib/api';

export function guestName(g: GuestSummary): string {
  return g.displayName || [g.firstName, g.lastName].filter(Boolean).join(' ');
}

/** Events this invitation admits to: linked ones plus open-to-all ones. */
export function admittedEvents(inv: Invitation, events: WeddingEvent[]): WeddingEvent[] {
  return events.filter((e) => e.openToAllGuests || inv.eventIds.includes(e.id));
}

export function allowanceLabel(inv: Invitation): string {
  return inv.type === 'GROUP'
    ? `Group · up to ${inv.maxAttendees} ${inv.maxAttendees === 1 ? 'person' : 'people'}`
    : 'Individual · 1 person';
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const STATUS_STYLE: Record<InvitationStatus | 'NONE', { label: string; className: string }> = {
  NONE: { label: 'Not invited', className: 'bg-gray-100 text-gray-600' },
  DRAFT: { label: 'Draft', className: 'bg-amber-100 text-amber-800' },
  PUBLISHED: { label: 'Published', className: 'bg-green-100 text-green-800' },
  REVOKED: { label: 'Revoked', className: 'bg-red-100 text-red-700' },
};

export function StatusBadge({ status }: { status: InvitationStatus | 'NONE' }) {
  const s = STATUS_STYLE[status];
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${s.className}`}>
      {s.label}
    </span>
  );
}

/** "Coming · 3 of 4", "Declined", or "No answer" from the guest's RSVP. */
export function rsvpLabel(inv: Invitation): string {
  const r = inv.rsvp;
  if (r?.status === 'CONFIRMED') {
    return inv.type === 'GROUP' ? `Coming · ${r.confirmedCount} of ${inv.maxAttendees}` : 'Coming';
  }
  if (r?.status === 'DECLINED') return 'Declined';
  if (r?.status === 'CANCELLED') return 'Cancelled';
  return 'No answer';
}

export function RsvpBadge({ inv }: { inv: Invitation }) {
  const s = inv.rsvp?.status;
  const className =
    s === 'CONFIRMED'
      ? 'bg-green-100 text-green-800'
      : s === 'DECLINED' || s === 'CANCELLED'
        ? 'bg-gray-200 text-gray-700'
        : 'bg-gray-100 text-gray-500';
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>
      {rsvpLabel(inv)}
    </span>
  );
}

export const dangerButton =
  'inline-flex items-center justify-center rounded-md border border-red-300 px-4 py-2 font-medium text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50';
