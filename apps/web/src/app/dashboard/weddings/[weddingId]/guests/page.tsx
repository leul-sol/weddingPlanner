import Link from 'next/link';
import { notFound } from 'next/navigation';
import { WeddingPermission } from '@wedlink/shared';
import { serverGet } from '@/lib/server-api';
import type { WeddingAccess } from '@/lib/api';
import { GuestsManager } from '@/components/guests/GuestsManager';

interface WeddingHeader {
  id: string;
  groomName: string;
  brideName: string;
  access: WeddingAccess;
}

/** Guest management (spec §6). GUESTS_VIEW to see; the API enforces every permission. */
export default async function GuestsPage({ params }: { params: Promise<{ weddingId: string }> }) {
  const { weddingId } = await params;
  const wedding = await serverGet<WeddingHeader>(`/weddings/${weddingId}`);
  if (!wedding) notFound();
  const can = (p: WeddingPermission) => wedding.access.permissions.includes(p);
  const name = `${wedding.groomName} & ${wedding.brideName}`;

  return (
    <div>
      <Link href={`/dashboard/weddings/${wedding.id}`} className="text-sm text-gold-dark hover:underline">
        ← {name}
      </Link>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-serif text-3xl font-semibold text-ink">Guests</h1>
          <p className="mt-1 text-ink/60">The guest list of this wedding only.</p>
        </div>
        {can(WeddingPermission.INVITES_MANAGE) && (
          <Link href={`/dashboard/weddings/${wedding.id}/invitations`} className="text-sm text-gold-dark hover:underline">
            Invitations →
          </Link>
        )}
      </div>

      {can(WeddingPermission.GUESTS_VIEW) ? (
        <GuestsManager
          weddingId={wedding.id}
          weddingName={name}
          canManage={can(WeddingPermission.GUESTS_MANAGE)}
          canImport={can(WeddingPermission.GUESTS_IMPORT)}
        />
      ) : (
        <div className="card mt-8 text-center text-ink/60">Your role in this wedding does not include the guest list.</div>
      )}
    </div>
  );
}
