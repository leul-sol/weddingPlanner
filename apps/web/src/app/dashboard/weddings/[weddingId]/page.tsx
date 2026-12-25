import Link from 'next/link';
import { notFound } from 'next/navigation';
import { serverGet } from '@/lib/server-api';
import { WeddingPermission } from '@wedlink/shared';
import { formatCalendarDate, formatEventRange, zoneLabel } from '@wedlink/shared';
import { RsvpSummary, WeddingAccess, WeddingDashboard } from '@/lib/api';
import { EventsSection } from '@/components/EventsSection';

interface WeddingDetail {
  id: string;
  title: string;
  groomName: string;
  brideName: string;
  date: string;
  timeZone: string;
  venueName: string | null;
  status: string;
  access: WeddingAccess;
}

export default async function WeddingDashboardPage({
  params,
}: {
  params: Promise<{ weddingId: string }>;
}) {
  const { weddingId } = await params;

  // Both calls are membership-verified by the backend WeddingAccessGuard.
  const wedding = await serverGet<WeddingDetail>(`/weddings/${weddingId}`);
  if (!wedding) notFound();
  const dash = await serverGet<WeddingDashboard>(
    `/weddings/${weddingId}/dashboard`,
  );
  const canViewRsvp = wedding.access.permissions.includes(WeddingPermission.RSVP_VIEW);
  const rsvp = canViewRsvp
    ? await serverGet<RsvpSummary>(`/weddings/${weddingId}/rsvp/summary`)
    : null;

  return (
    <div>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-serif text-3xl font-semibold text-ink">
            {wedding.groomName} &amp; {wedding.brideName}
          </h1>
          <p className="mt-1 text-ink/60">
            {formatCalendarDate(wedding.date)}
            {wedding.venueName ? ` · ${wedding.venueName}` : ''}
          </p>
        </div>
        <span className="rounded-full bg-green-100 px-3 py-1 text-sm font-medium text-green-800">
          {wedding.status}
        </span>
      </div>

      {dash && (
        <>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="Registered guests" value={dash.guests} />
            <Metric label="Invitations" value={dash.invitations} />
            <Metric label="Invitations published" value={dash.invitesSent} />
            <Metric label="Events" value={dash.events} />
            <Metric label="RSVP confirmed" value={dash.rsvp.confirmed} />
            <Metric label="RSVP pending" value={dash.rsvp.pending} />
            <Metric label="RSVP declined" value={dash.rsvp.declined} />
            <Metric label="Checked in" value={dash.checkedIn} />
            <Metric label="Published albums" value={dash.publishedAlbums} />
            <Metric label="Approved media" value={dash.media.approved} />
            <Metric label="Pending media" value={dash.media.pending} />
            <Metric
              label="Revoked invitations"
              value={dash.revokedInvitations}
            />
          </div>

          <p className="mt-6 text-sm text-ink/50">
            All figures are computed live from this wedding&apos;s records.
          </p>
        </>
      )}

      {rsvp && (
        <section className="card mt-8">
          <h2 className="font-serif text-xl font-semibold text-ink">RSVP</h2>
          <p className="mt-1 text-sm text-ink/60">
            {rsvp.people.confirmed} of {rsvp.people.invited}{' '}
            {rsvp.people.invited === 1 ? 'person' : 'people'} confirmed ·{' '}
            {rsvp.invitations.confirmed} coming, {rsvp.invitations.declined} declined,{' '}
            {rsvp.invitations.pending} not answered (of {rsvp.invitations.published} published
            invitations)
          </p>
          <p className="mt-2 text-sm text-ink/60">
            {!rsvp.window.open
              ? rsvp.window.closedReason === 'WEDDING_ENDED'
                ? 'RSVP is closed: the wedding is marked completed.'
                : 'RSVP is closed: the deadline has passed.'
              : rsvp.window.deadline
                ? `Guests can answer until ${formatEventRange(
                    rsvp.window.deadline,
                    null,
                    rsvp.window.timeZone,
                  )} (${zoneLabel(rsvp.window.deadline, rsvp.window.timeZone)}).`
                : 'No RSVP deadline: guests can answer or change their answer at any time.'}
          </p>
        </section>
      )}

      {wedding.access.permissions.includes(WeddingPermission.GUESTS_VIEW) && (
        <Link
          href={`/dashboard/weddings/${wedding.id}/guests`}
          className="card mt-8 flex items-center justify-between transition-colors hover:border-gold"
        >
          <div>
            <h2 className="font-serif text-xl font-semibold text-ink">Guests</h2>
            <p className="mt-1 text-sm text-ink/60">
              Add, edit and organize guests; import from Excel or CSV; export the list.
            </p>
          </div>
          <span className="text-gold-dark">Manage →</span>
        </Link>
      )}

      {wedding.access.permissions.includes(WeddingPermission.INVITES_MANAGE) && (
        <Link
          href={`/dashboard/weddings/${wedding.id}/invitations`}
          className="card mt-4 flex items-center justify-between transition-colors hover:border-gold"
        >
          <div>
            <h2 className="font-serif text-xl font-semibold text-ink">Invitations</h2>
            <p className="mt-1 text-sm text-ink/60">
              Create, publish and share invitations and QR codes for your guests.
            </p>
          </div>
          <span className="text-gold-dark">Manage →</span>
        </Link>
      )}

      {wedding.access.permissions.includes(WeddingPermission.WEDDING_EDIT) && (
        <Link
          href={`/dashboard/weddings/${wedding.id}/design`}
          className="card mt-4 flex items-center justify-between transition-colors hover:border-gold"
        >
          <div>
            <h2 className="font-serif text-xl font-semibold text-ink">Invitation design</h2>
            <p className="mt-1 text-sm text-ink/60">
              Choose a template, customize it in English and Amharic, and preview it live.
            </p>
          </div>
          <span className="text-gold-dark">Design →</span>
        </Link>
      )}

      {wedding.access.permissions.includes(WeddingPermission.CHECKIN_SCAN) && (
        <Link
          href={`/dashboard/weddings/${wedding.id}/checkin`}
          className="card mt-4 flex items-center justify-between transition-colors hover:border-gold"
        >
          <div>
            <h2 className="font-serif text-xl font-semibold text-ink">Entrance check-in</h2>
            <p className="mt-1 text-sm text-ink/60">
              Scan invitation QR codes at the door, or find guests by name.
            </p>
          </div>
          <span className="text-gold-dark">Open →</span>
        </Link>
      )}

      <EventsSection
        weddingId={wedding.id}
        timeZone={wedding.timeZone}
        canManage={wedding.access.permissions.includes(
          WeddingPermission.EVENTS_MANAGE,
        )}
      />
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="card">
      <div className="text-3xl font-semibold text-gold-dark">{value}</div>
      <div className="mt-1 text-sm text-ink/60">{label}</div>
    </div>
  );
}
