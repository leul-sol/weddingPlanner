import Link from 'next/link';
import { notFound } from 'next/navigation';
import { WeddingPermission } from '@wedlink/shared';
import { serverGet } from '@/lib/server-api';
import type { WeddingAccess, WeddingEvent } from '@/lib/api';
import { CheckinStation } from '@/components/checkin/CheckinStation';

interface WeddingDetail {
  id: string;
  groomName: string;
  brideName: string;
  timeZone: string;
  access: WeddingAccess;
}

/** Entrance check-in (spec §8). Needs CHECKIN_SCAN; the API enforces it on every call. */
export default async function CheckinPage({ params }: { params: Promise<{ weddingId: string }> }) {
  const { weddingId } = await params;
  const wedding = await serverGet<WeddingDetail>(`/weddings/${weddingId}`);
  if (!wedding) notFound();

  const back = (
    <Link href={`/dashboard/weddings/${wedding.id}`} className="text-sm text-gold-dark hover:underline">
      ← {wedding.groomName} &amp; {wedding.brideName}
    </Link>
  );

  if (!wedding.access.permissions.includes(WeddingPermission.CHECKIN_SCAN)) {
    return (
      <div>
        {back}
        <div className="card mt-4">You do not have permission to check guests in for this wedding.</div>
      </div>
    );
  }

  const events = (await serverGet<WeddingEvent[]>(`/weddings/${weddingId}/events`)) ?? [];

  return (
    <div>
      {back}
      <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">Entrance check-in</h1>
      <p className="mt-1 mb-6 text-sm text-ink/60">
        Scan the guest&apos;s QR code, or search by name if it cannot be scanned. Several staff can
        scan at the same time; nobody is admitted beyond their invitation.
      </p>
      <CheckinStation
        weddingId={wedding.id}
        events={events}
        timeZone={wedding.timeZone}
        canViewReport={wedding.access.permissions.includes(WeddingPermission.REPORTS_VIEW)}
      />
    </div>
  );
}
