import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { TemplateLanguage } from '@wedlink/shared';
import { publicGet } from '@/lib/server-api';
import type { PublicInvitation } from '@/lib/api';
import { InvitationView } from '@/components/invitation/InvitationView';
import { RsvpForm } from '@/components/invitation/RsvpForm';

/**
 * Guest invitation page (spec §5.5). Anyone holding the link can open it;
 * there is no sign-in. Always rendered from live data, so wedding, event and
 * design changes show at once. Shown in the guest's language (English or
 * Amharic) with a switch; times are in the wedding's time zone.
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
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { token } = await params;
  const { lang: requested } = await searchParams;
  const data = await publicGet<PublicInvitation>(`/public/invitations/${encodeURIComponent(token)}`);
  if (!data) notFound();

  const lang: TemplateLanguage =
    requested === 'am' ? 'AM' : requested === 'en' ? 'EN' : data.invitation.language;
  const other: TemplateLanguage = lang === 'EN' ? 'AM' : 'EN';
  const href = `/i/${encodeURIComponent(token)}?lang=${other.toLowerCase()}`;

  return (
    <main className="min-h-screen">
      <InvitationView
        content={data}
        template={data.template}
        lang={lang}
        toolbar={
          <div className="mb-4 text-right text-sm">
            <Link
              href={href}
              hrefLang={other === 'AM' ? 'am' : 'en'}
              className="rounded-full border px-3 py-1 opacity-80 hover:opacity-100"
              style={{ borderColor: data.template.palette.accent }}
            >
              {other === 'AM' ? 'አማርኛ' : 'English'}
            </Link>
          </div>
        }
        rsvp={<RsvpForm key={lang} token={token} initial={data} lang={lang} template={data.template} />}
        entryPass={{
          imageUrl: `/api/public/invitations/${encodeURIComponent(token)}/qr.svg`,
          downloadUrl: `/api/public/invitations/${encodeURIComponent(token)}/qr.png?size=1024&download=1`,
        }}
      />
    </main>
  );
}
