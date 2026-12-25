import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  InvitationStatus,
  RsvpClosedReason,
  WeddingStatus,
  builtInTemplate,
  normalizeTemplateConfig,
} from '@wedlink/shared';

/**
 * The guest-facing view of an invitation, resolved by its opaque token
 * (spec §5.5, §7). Guests have no account; holding the token is the only
 * credential, so the view contains only what the invitation itself shows:
 * no ids, no token, no guest contact details or notes, no other guests.
 *
 * Every failure (malformed, unknown, draft, revoked, archived wedding) gives
 * the same 404, so a response never tells which tokens exist or what state
 * they are in.
 */

/** Tokens are 43 base64url chars today; allow some room without hitting the DB for junk. */
const TOKEN_RE = /^[A-Za-z0-9_-]{20,128}$/;

/** Weddings whose invitations no longer open at all. */
const HIDDEN_WEDDING_STATUSES: string[] = [WeddingStatus.ARCHIVED, WeddingStatus.SUSPENDED];

export const INVITATION_UNAVAILABLE =
  'This invitation link is not valid. It may have been replaced or withdrawn; please contact the couple.';

export function unavailable(): NotFoundException {
  return new NotFoundException(INVITATION_UNAVAILABLE);
}

export function isPlausibleToken(token: string): boolean {
  return TOKEN_RE.test(token);
}

const publicSelect = {
  status: true,
  type: true,
  displayName: true,
  maxAttendees: true,
  personalMessage: true,
  guest: { select: { language: true } },
  attendees: {
    where: { name: { not: null } },
    select: { name: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  events: { select: { eventId: true } },
  rsvp: {
    select: {
      status: true,
      confirmedCount: true,
      dietaryNotes: true,
      accessibility: true,
      respondedAt: true,
    },
  },
  wedding: {
    select: {
      id: true,
      status: true,
      title: true,
      groomName: true,
      brideName: true,
      description: true,
      date: true,
      startTime: true,
      endTime: true,
      timeZone: true,
      venueName: true,
      venueAddress: true,
      mapUrl: true,
      contactInfo: true,
      theme: true,
      invitationTemplate: { select: { key: true, config: true } },
      defaultLanguage: true,
      rsvpDeadline: true,
      rsvpRequired: true,
    },
  },
} satisfies Prisma.InvitationSelect;

/** Why RSVP is closed right now, or null while guests can still answer. */
export function rsvpClosedReason(
  wedding: { status: string; rsvpDeadline: Date | null },
  now = new Date(),
): RsvpClosedReason | null {
  if (wedding.status === WeddingStatus.COMPLETED) return 'WEDDING_ENDED';
  if (wedding.rsvpDeadline && wedding.rsvpDeadline.getTime() <= now.getTime()) {
    return 'DEADLINE_PASSED';
  }
  return null;
}

export async function loadPublicInvitation(
  db: Prisma.TransactionClient,
  token: string,
) {
  if (!isPlausibleToken(token)) throw unavailable();
  const inv = await db.invitation.findUnique({ where: { token }, select: publicSelect });
  if (
    !inv ||
    inv.status !== InvitationStatus.PUBLISHED ||
    HIDDEN_WEDDING_STATUSES.includes(inv.wedding.status)
  ) {
    throw unavailable();
  }

  const {
    id: weddingId,
    status: weddingStatus,
    rsvpDeadline,
    rsvpRequired,
    theme,
    invitationTemplate,
    ...wedding
  } = inv.wedding;
  // The chosen design, else the built-in named by the legacy theme field.
  const template = invitationTemplate
    ? normalizeTemplateConfig(invitationTemplate.config, invitationTemplate.key ?? theme)
    : builtInTemplate(theme);
  const linked = inv.events.map((e) => e.eventId);
  // Events the invitation admits to: linked ones plus open-to-all ones.
  const events = await db.weddingEvent.findMany({
    where: { weddingId, OR: [{ openToAllGuests: true }, { id: { in: linked } }] },
    orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
    select: {
      name: true,
      description: true,
      startsAt: true,
      endsAt: true,
      venueName: true,
      venueAddress: true,
    },
  });

  const closedReason = rsvpClosedReason({ status: weddingStatus, rsvpDeadline });
  return {
    invitation: {
      displayName: inv.displayName,
      type: inv.type,
      maxAttendees: inv.maxAttendees,
      personalMessage: inv.personalMessage,
      attendeeNames: inv.attendees.flatMap((a) => (a.name ? [a.name] : [])),
      language: inv.guest.language,
    },
    wedding,
    template,
    events,
    rsvp: inv.rsvp,
    rsvpWindow: {
      open: closedReason === null,
      closedReason,
      deadline: rsvpDeadline,
      required: rsvpRequired,
    },
  };
}

export type PublicInvitation = Awaited<ReturnType<typeof loadPublicInvitation>>;

/**
 * The token, if it opens a published invitation of a visible wedding (the
 * same rule as the guest page). Used for the guest's own QR code image.
 */
export async function assertPublicToken(db: Prisma.TransactionClient, token: string): Promise<string> {
  if (!isPlausibleToken(token)) throw unavailable();
  const inv = await db.invitation.findUnique({
    where: { token },
    select: { status: true, displayName: true, wedding: { select: { status: true } } },
  });
  if (
    !inv ||
    inv.status !== InvitationStatus.PUBLISHED ||
    HIDDEN_WEDDING_STATUSES.includes(inv.wedding.status)
  ) {
    throw unavailable();
  }
  return inv.displayName;
}
