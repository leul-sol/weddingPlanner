import type { CSSProperties, ReactNode } from 'react';
import {
  DATE_LOCALES,
  FONT_STACKS,
  GUEST_STRINGS,
  fillGuestString,
  fillTemplateText,
  formatCalendarDate,
  formatEventRange,
  zoneLabel,
  type TemplateConfig,
  type TemplateLanguage,
} from '@wedlink/shared';
import type { PublicInvitation } from '@/lib/api';

export type InvitationContent = Pick<PublicInvitation, 'invitation' | 'wedding' | 'events'>;

/**
 * The invitation as guests see it, drawn from a template config. Used by the
 * guest page and by the designer's live preview, so the preview is exact.
 * Everything from the template or the wedding is rendered as text.
 */
export function InvitationView({
  content,
  template,
  lang,
  rsvp,
  toolbar,
  entryPass,
}: {
  content: InvitationContent;
  template: TemplateConfig;
  lang: TemplateLanguage;
  /** The RSVP section (form or preview). */
  rsvp?: ReactNode;
  /** The guest's entry QR code: an image URL and a download URL, or a preview placeholder. */
  entryPass?: { imageUrl: string; downloadUrl: string } | 'placeholder';
  /** Shown above the card, e.g. the language switch. */
  toolbar?: ReactNode;
}) {
  const { invitation, wedding, events } = content;
  const { palette, layout } = template;
  const texts = template.texts[lang];
  const s = GUEST_STRINGS[lang];
  const vars = { guest: invitation.displayName, groom: wedding.groomName, bride: wedding.brideName };
  const tz = wedding.timeZone;
  const dateLocale = DATE_LOCALES[lang].date;
  const mapUrl = safeHttpUrl(wedding.mapUrl);
  const heading: CSSProperties = { fontFamily: FONT_STACKS[template.fonts.heading], color: palette.primary };
  const card: CSSProperties = { background: palette.surface, borderColor: `${palette.accent}55` };
  const centered = layout !== 'MODERN';

  const rootStyle = {
    background: palette.background,
    color: palette.text,
    fontFamily: FONT_STACKS[template.fonts.body],
    '--inv-primary': palette.primary,
    '--inv-accent': palette.accent,
    '--inv-surface': palette.surface,
    '--inv-text': palette.text,
  } as CSSProperties;

  const headerStyle: CSSProperties = {
    ...card,
    ...(layout === 'CLASSIC' ? { border: `4px double ${palette.accent}` } : {}),
    ...(layout === 'MODERN' ? { borderLeft: `8px solid ${palette.accent}` } : {}),
  };

  return (
    <div lang={lang === 'AM' ? 'am' : 'en'} style={rootStyle} className="min-h-full px-4 py-10 sm:py-14">
      <article className="mx-auto max-w-2xl">
        {toolbar}
        <header
          className={`overflow-hidden rounded-2xl border shadow-card ${centered ? 'text-center' : 'text-left'}`}
          style={headerStyle}
        >
          {layout === 'TILET' && <TiletBand primary={palette.primary} accent={palette.accent} surface={palette.surface} />}
          <div className="px-6 py-12 sm:px-12">
            {layout === 'FLORAL' && <Flourish color={palette.accent} />}
            {texts.greeting && (
              <p
                className={`text-sm ${lang === 'EN' ? 'uppercase tracking-[0.25em]' : 'tracking-wide'}`}
                style={{ color: palette.accent }}
              >
                {fillTemplateText(texts.greeting, vars)}
              </p>
            )}
            {texts.invite && <p className="mt-6 opacity-80">{fillTemplateText(texts.invite, vars)}</p>}
            <h1 className="mt-4 text-4xl font-semibold sm:text-5xl" style={heading}>
              {wedding.groomName}
              <span className="mx-3" style={{ color: palette.accent }}>
                {s.and}
              </span>
              {wedding.brideName}
            </h1>
            <p className="mt-6 text-xl" style={{ fontFamily: FONT_STACKS[template.fonts.heading] }}>
              {formatCalendarDate(wedding.date, dateLocale)}
            </p>
            {lang === 'AM' && (
              <p className="text-sm opacity-60">({formatCalendarDate(wedding.date, 'en-US')})</p>
            )}
            {wedding.venueName && <p className="mt-1 opacity-70">{wedding.venueName}</p>}

            {invitation.personalMessage && (
              <p className={`mt-8 max-w-md whitespace-pre-line italic opacity-80 ${centered ? 'mx-auto' : ''}`}>
                {invitation.personalMessage}
              </p>
            )}
            {wedding.description && (
              <p className={`mt-6 max-w-md whitespace-pre-line opacity-70 ${centered ? 'mx-auto' : ''}`}>
                {wedding.description}
              </p>
            )}
            {invitation.type === 'GROUP' && (
              <p className="mt-8 text-sm opacity-70">
                {fillGuestString(invitation.attendeeNames.length ? s.groupForNames : s.groupFor, {
                  n: invitation.maxAttendees,
                  names: invitation.attendeeNames.join(', '),
                })}
              </p>
            )}
            {texts.closing && <p className="mt-8 opacity-80">{fillTemplateText(texts.closing, vars)}</p>}
            {layout === 'FLORAL' && <Flourish color={palette.accent} flip />}
          </div>
          {layout === 'TILET' && <TiletBand primary={palette.primary} accent={palette.accent} surface={palette.surface} />}
        </header>

        {entryPass && (
          <section
            className="mt-8 rounded-xl border p-6 text-center shadow-card"
            style={card}
            aria-labelledby="entry-pass"
          >
            <h2 id="entry-pass" className="text-2xl font-semibold" style={heading}>
              {s.entryTitle}
            </h2>
            {entryPass === 'placeholder' ? (
              <div
                className="mx-auto mt-4 flex h-48 w-48 items-center justify-center rounded-lg border-2 border-dashed p-4 text-sm opacity-60"
                style={{ borderColor: palette.accent }}
              >
                {s.entryPreview}
              </div>
            ) : (
              <>
                {/* Black on white with a quiet zone, whatever the design, so it always scans. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={entryPass.imageUrl}
                  alt={s.entryTitle}
                  width={224}
                  height={224}
                  className="mx-auto mt-4 h-56 w-56 rounded-lg bg-white"
                />
                <a
                  href={entryPass.downloadUrl}
                  className="mt-3 inline-block text-sm font-medium hover:underline"
                  style={{ color: palette.primary }}
                >
                  {s.entrySave}
                </a>
              </>
            )}
            <p className="mx-auto mt-3 max-w-sm text-sm opacity-70">{s.entryHelp}</p>
          </section>
        )}

        {events.length > 0 && (
          <section className="mt-8" aria-labelledby="schedule">
            {texts.scheduleTitle && (
              <h2
                id="schedule"
                className={`text-2xl font-semibold ${centered ? 'text-center' : ''}`}
                style={heading}
              >
                {fillTemplateText(texts.scheduleTitle, vars)}
              </h2>
            )}
            <ul className="mt-4 space-y-3">
              {events.map((ev) => (
                <li key={`${ev.startsAt}-${ev.name}`} className="rounded-xl border p-6 shadow-card" style={card}>
                  <h3 className="text-lg font-semibold" style={heading}>
                    {ev.name}
                  </h3>
                  <p className="mt-1 text-sm opacity-90">
                    {formatEventRange(ev.startsAt, ev.endsAt, tz, dateLocale)}{' '}
                    <span className="opacity-60">({zoneLabel(ev.startsAt, tz, DATE_LOCALES[lang].time)})</span>
                  </p>
                  {(ev.venueName || ev.venueAddress) && (
                    <p className="mt-1 text-sm opacity-70">
                      {[ev.venueName, ev.venueAddress].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  {ev.description && (
                    <p className="mt-2 whitespace-pre-line text-sm opacity-70">{ev.description}</p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {(wedding.venueAddress || mapUrl || wedding.contactInfo) && (
          <section className="mt-8 space-y-2 rounded-xl border p-6 text-sm shadow-card" style={card}>
            {wedding.venueAddress && (
              <p>
                <span className="opacity-60">{s.venue} </span>
                {wedding.venueName ? `${wedding.venueName}, ` : ''}
                {wedding.venueAddress}
              </p>
            )}
            {mapUrl && (
              <p>
                <a
                  className="font-medium hover:underline"
                  style={{ color: palette.primary }}
                  href={mapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {s.openMap}
                </a>
              </p>
            )}
            {wedding.contactInfo && (
              <p className="whitespace-pre-line">
                <span className="opacity-60">{s.questions} </span>
                {wedding.contactInfo}
              </p>
            )}
          </section>
        )}

        {rsvp && (
          <section className="mt-8 rounded-xl border p-6 shadow-card" style={card} aria-labelledby="rsvp">
            {texts.rsvpTitle && (
              <h2 id="rsvp" className="text-2xl font-semibold" style={heading}>
                {fillTemplateText(texts.rsvpTitle, vars)}
              </h2>
            )}
            {rsvp}
          </section>
        )}

        <p className="mt-10 text-center text-xs opacity-50">{s.footer} · WedLink</p>
      </article>
    </div>
  );
}

/** Woven border band in the style of Ethiopian tilet cloth. */
function TiletBand({ primary, accent, surface }: { primary: string; accent: string; surface: string }) {
  return (
    <div
      aria-hidden
      className="h-4 w-full"
      style={{
        backgroundImage: `repeating-linear-gradient(90deg, ${primary} 0 14px, ${accent} 14px 20px, ${surface} 20px 23px, ${accent} 23px 29px, ${primary} 29px 32px, ${surface} 32px 36px)`,
      }}
    />
  );
}

function Flourish({ color, flip }: { color: string; flip?: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 200 24"
      className={`mx-auto h-6 w-48 ${flip ? 'mt-8 rotate-180' : 'mb-6'}`}
      fill="none"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <path d="M100 12c-12-10-28-10-40 0s-28 10-40 0M100 12c12-10 28-10 40 0s28 10 40 0" />
      <circle cx="100" cy="12" r="3" fill={color} />
      <path d="M60 12c4-6 10-8 14-6M140 12c-4-6-10-8-14-6" />
    </svg>
  );
}

/** Only http(s) links are rendered; anything else (javascript:, data:) is dropped. */
export function safeHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}
