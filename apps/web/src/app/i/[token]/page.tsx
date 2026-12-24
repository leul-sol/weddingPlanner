import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { formatCalendarDate, formatEventRange, zoneLabel } from '@wedlink/shared';
import { publicGet } from '@/lib/server-api';
import type { PublicInvitation } from '@/lib/api';
import { RsvpForm } from './RsvpForm';

/**
 * Guest invitation page (spec §5.5). Anyone holding the link can open it;
 * there is no sign-in. Always rendered from live data, so wedding and event
 * changes show at once. Times are shown in the wedding's time zone, whatever
 * the zone of the server or the guest's device.
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Your wedding invitation · WedLink',
  // The URL is a bearer link: keep it out of search engines and out of the
  // Referer header sent to map or other sites the guest opens from here.
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function InvitationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const data = await publicGet<PublicInvitation>(
    `/public/invitations/${encodeURIComponent(token)}`,
  );
  if (!data) notFound();

  const { invitation, wedding, events } = data;
  const tz = wedding.timeZone;
  const mapUrl = safeHttpUrl(wedding.mapUrl);

  return (
    <main className="min-h-screen bg-ivory px-4 py-10 sm:py-16">
      <article className="mx-auto max-w-2xl">
        <header className="rounded-2xl border border-champagne/60 bg-white px-6 py-12 text-center shadow-card sm:px-12">
          <p className="text-sm uppercase tracking-[0.25em] text-gold-dark">
            Dear {invitation.displayName}
          </p>
          <p className="mt-6 text-ink/70">You are warmly invited to the wedding of</p>
          <h1 className="mt-4 font-serif text-4xl font-semibold text-ink sm:text-5xl">
            {wedding.groomName}
            <span className="mx-3 text-gold">&amp;</span>
            {wedding.brideName}
          </h1>
          <p className="mt-6 font-serif text-xl text-ink/80">{formatCalendarDate(wedding.date)}</p>
          {wedding.venueName && <p className="mt-1 text-ink/60">{wedding.venueName}</p>}

          {invitation.personalMessage && (
            <p className="mx-auto mt-8 max-w-md whitespace-pre-line italic text-ink/70">
              {invitation.personalMessage}
            </p>
          )}
          {wedding.description && (
            <p className="mx-auto mt-6 max-w-md whitespace-pre-line text-ink/60">
              {wedding.description}
            </p>
          )}

          {invitation.type === 'GROUP' && (
            <p className="mt-8 text-sm text-ink/60">
              This invitation is for up to {invitation.maxAttendees}{' '}
              {invitation.maxAttendees === 1 ? 'person' : 'people'}
              {invitation.attendeeNames.length > 0 && `: ${invitation.attendeeNames.join(', ')}`}.
            </p>
          )}
        </header>

        {events.length > 0 && (
          <section className="mt-8" aria-labelledby="schedule">
            <h2 id="schedule" className="text-center font-serif text-2xl font-semibold text-ink">
              Schedule
            </h2>
            <ul className="mt-4 space-y-3">
              {events.map((ev) => (
                <li key={`${ev.startsAt}-${ev.name}`} className="card">
                  <h3 className="font-serif text-lg font-semibold text-gold-dark">{ev.name}</h3>
                  <p className="mt-1 text-sm text-ink/80">
                    {formatEventRange(ev.startsAt, ev.endsAt, tz)}{' '}
                    <span className="text-ink/50">({zoneLabel(ev.startsAt, tz)})</span>
                  </p>
                  {(ev.venueName || ev.venueAddress) && (
                    <p className="mt-1 text-sm text-ink/60">
                      {[ev.venueName, ev.venueAddress].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  {ev.description && (
                    <p className="mt-2 whitespace-pre-line text-sm text-ink/60">{ev.description}</p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {(wedding.venueAddress || mapUrl || wedding.contactInfo) && (
          <section className="card mt-8 space-y-2 text-sm">
            {wedding.venueAddress && (
              <p>
                <span className="text-ink/50">Venue: </span>
                {wedding.venueName ? `${wedding.venueName}, ` : ''}
                {wedding.venueAddress}
              </p>
            )}
            {mapUrl && (
              <p>
                <a
                  className="text-gold-dark hover:underline"
                  href={mapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open the map →
                </a>
              </p>
            )}
            {wedding.contactInfo && (
              <p className="whitespace-pre-line">
                <span className="text-ink/50">Questions? </span>
                {wedding.contactInfo}
              </p>
            )}
          </section>
        )}

        <RsvpForm token={token} initial={data} />

        <p className="mt-10 text-center text-xs text-ink/40">
          This link is your personal invitation. · WedLink
        </p>
      </article>
    </main>
  );
}

/** Only http(s) links are rendered; anything else (javascript:, data:) is dropped. */
function safeHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}
