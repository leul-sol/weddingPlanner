import Link from 'next/link';
import { notFound } from 'next/navigation';
import { WeddingPermission } from '@wedlink/shared';
import { serverGet } from '@/lib/server-api';
import { WeddingAccess } from '@/lib/api';
import { InvitationsManager } from '@/components/invitations/InvitationsManager';

interface WeddingHeader {
  id: string;
  groomName: string;
  brideName: string;
  access: WeddingAccess;
}

export default async function InvitationsPage({
  params,
}: {
  params: Promise<{ weddingId: string }>;
}) {
  const { weddingId } = await params;
  // Membership-verified by the API; null means no access.
  const wedding = await serverGet<WeddingHeader>(`/weddings/${weddingId}`);
  if (!wedding) notFound();
  const can = (p: WeddingPermission) => wedding.access.permissions.includes(p);

  return (
    <div>
      <Link
        href={`/dashboard/weddings/${wedding.id}`}
        className="text-sm text-gold-dark hover:underline"
      >
        ← {wedding.groomName} &amp; {wedding.brideName}
      </Link>
      <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">Invitations</h1>
      <p className="mt-1 text-ink/60">
        One invitation per guest. Publish it, then share the link or QR code.
      </p>

      {can(WeddingPermission.INVITES_MANAGE) ? (
        <InvitationsManager
          weddingId={wedding.id}
          canRevoke={can(WeddingPermission.INVITES_REVOKE)}
          canShare={can(WeddingPermission.INVITES_SEND)}
        />
      ) : (
        <div className="card mt-8 text-center text-ink/60">
          Your role in this wedding does not include managing invitations.
        </div>
      )}
    </div>
  );
}
