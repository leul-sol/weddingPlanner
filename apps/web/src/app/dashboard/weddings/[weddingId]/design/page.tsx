import Link from 'next/link';
import { notFound } from 'next/navigation';
import { WeddingPermission } from '@wedlink/shared';
import { serverGet } from '@/lib/server-api';
import type { PublicInvitation, WeddingAccess, WeddingEvent, WeddingTemplates } from '@/lib/api';
import { Designer } from '@/components/designer/Designer';

interface WeddingDetail {
  id: string;
  groomName: string;
  brideName: string;
  description: string | null;
  date: string;
  startTime: string | null;
  endTime: string | null;
  timeZone: string;
  venueName: string | null;
  venueAddress: string | null;
  mapUrl: string | null;
  contactInfo: string | null;
  theme: string;
  title: string;
  defaultLanguage: 'EN' | 'AM';
  rsvpDeadline: string | null;
  rsvpRequired: boolean;
  events: WeddingEvent[];
  access: WeddingAccess;
}

/** Invitation designer (spec §5.1, §5.2). Needs WEDDING_EDIT; the API enforces it. */
export default async function DesignPage({ params }: { params: Promise<{ weddingId: string }> }) {
  const { weddingId } = await params;
  const wedding = await serverGet<WeddingDetail>(`/weddings/${weddingId}`);
  if (!wedding) notFound();

  const back = (
    <Link href={`/dashboard/weddings/${wedding.id}`} className="text-sm text-gold-dark hover:underline">
      ← {wedding.groomName} &amp; {wedding.brideName}
    </Link>
  );
  if (!wedding.access.permissions.includes(WeddingPermission.WEDDING_EDIT)) {
    return (
      <div>
        {back}
        <div className="card mt-4">You do not have permission to change this wedding&apos;s invitation design.</div>
      </div>
    );
  }
  const templates = await serverGet<WeddingTemplates>(`/weddings/${weddingId}/templates`);
  if (!templates) notFound();

  // Real wedding details with a sample guest, so the preview shows what guests will see.
  const sample: Omit<PublicInvitation, 'template'> = {
    invitation: {
      displayName: '',
      type: 'INDIVIDUAL',
      maxAttendees: 1,
      personalMessage: null,
      attendeeNames: [],
      language: wedding.defaultLanguage,
    },
    wedding: {
      title: wedding.title,
      groomName: wedding.groomName,
      brideName: wedding.brideName,
      description: wedding.description,
      date: wedding.date,
      startTime: wedding.startTime,
      endTime: wedding.endTime,
      timeZone: wedding.timeZone,
      venueName: wedding.venueName,
      venueAddress: wedding.venueAddress,
      mapUrl: wedding.mapUrl,
      contactInfo: wedding.contactInfo,
      theme: wedding.theme,
      defaultLanguage: wedding.defaultLanguage,
    },
    // All events (already sorted by start); a real guest sees only those their invitation admits to.
    events: wedding.events.map((e) => ({
        name: e.name,
        description: e.description,
        startsAt: e.startsAt,
        endsAt: e.endsAt,
        venueName: e.venueName,
        venueAddress: e.venueAddress,
      })),
    rsvp: null,
    rsvpWindow: { open: true, closedReason: null, deadline: wedding.rsvpDeadline, required: wedding.rsvpRequired },
  };

  return (
    <div>
      {back}
      <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">Invitation design</h1>
      <p className="mt-1 mb-6 text-sm text-ink/60">
        Pick a design, customize colours, fonts and wording in English and Amharic, and see the
        result as you type. Guests see the design marked “In use”.
      </p>
      <Designer weddingId={wedding.id} initial={templates} sample={sample} defaultLanguage={wedding.defaultLanguage} />
    </div>
  );
}
