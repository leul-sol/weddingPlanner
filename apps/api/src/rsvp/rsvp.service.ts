import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InvitationStatus, RSVPStatus, RsvpClosedReason, WeddingStatus } from '@wedlink/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  isPlausibleToken,
  loadPublicInvitation,
  rsvpClosedReason,
  unavailable,
} from '../invitations/public-invitation';
import { SubmitRsvpDto } from './dto/rsvp.dto';

const CLOSED_MESSAGE: Record<RsvpClosedReason, string> = {
  DEADLINE_PASSED: 'The RSVP deadline has passed. Please contact the couple directly.',
  WEDDING_ENDED: 'This wedding has taken place; RSVP is closed.',
};

/**
 * RSVP (spec §7). One response per invitation, covering all of its events.
 *
 * CRITICAL RULE: confirmedCount never exceeds the invitation's maxAttendees.
 * The allowance is read from the database inside the same transaction that
 * writes the answer, with the invitation row locked. Editing an invitation
 * takes the same lock and refuses to drop the allowance below the confirmed
 * count, so the two can never interleave into an over-allowance state.
 *
 * Guests may change their answer as often as they like until the deadline
 * (Wedding.rsvpDeadline) or until the wedding is marked COMPLETED.
 */
@Injectable()
export class RsvpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** PUBLIC: submit or change an RSVP with the invitation's opaque token. */
  async submitByToken(token: string, dto: SubmitRsvpDto) {
    if (!isPlausibleToken(token)) throw unavailable();

    const result = await this.prisma.$transaction(async (tx) => {
      const [inv] = await tx.$queryRaw<
        { id: string; weddingId: string; status: string; maxAttendees: number }[]
      >`
        SELECT id, "weddingId", status::text AS status, "maxAttendees"
        FROM "Invitation" WHERE token = ${token}
        FOR UPDATE`;
      if (!inv || inv.status !== InvitationStatus.PUBLISHED) throw unavailable();

      const wedding = await tx.wedding.findUniqueOrThrow({
        where: { id: inv.weddingId },
        select: { status: true, rsvpDeadline: true },
      });
      if (wedding.status === WeddingStatus.ARCHIVED || wedding.status === WeddingStatus.SUSPENDED) {
        throw unavailable();
      }
      const closed = rsvpClosedReason(wedding);
      if (closed) throw new ConflictException(CLOSED_MESSAGE[closed]);

      const confirmedCount = countFor(dto, inv.maxAttendees);
      const data = {
        status: dto.status as RSVPStatus,
        confirmedCount,
        dietaryNotes: clean(dto.dietaryNotes),
        accessibility: clean(dto.accessibility),
        respondedAt: new Date(),
      };
      const previous = await tx.rSVPResponse.findUnique({
        where: { invitationId: inv.id },
        select: { status: true, confirmedCount: true },
      });
      await tx.rSVPResponse.upsert({
        where: { invitationId: inv.id },
        create: { invitationId: inv.id, ...data },
        update: data,
      });
      return { inv, previous, confirmedCount };
    });

    await this.audit.record({
      weddingId: result.inv.weddingId,
      action:
        result.previous && result.previous.status !== RSVPStatus.PENDING
          ? 'RSVP_UPDATED'
          : 'RSVP_SUBMITTED',
      target: result.inv.id,
      metadata: {
        status: dto.status,
        confirmedCount: result.confirmedCount,
        ...(result.previous
          ? { previousStatus: result.previous.status, previousCount: result.previous.confirmedCount }
          : {}),
      },
    });

    return loadPublicInvitation(this.prisma, token);
  }

  /**
   * RSVP figures for the organizer. Only published invitations count: drafts
   * and revoked ones cannot be answered. "pending" means no answer yet.
   */
  async summary(weddingId: string) {
    const published = { weddingId, status: InvitationStatus.PUBLISHED };
    const [wedding, invitations, invited, confirmed, declined] = await this.prisma.$transaction([
      this.prisma.wedding.findUniqueOrThrow({
        where: { id: weddingId },
        select: { status: true, rsvpDeadline: true, rsvpRequired: true, timeZone: true },
      }),
      this.prisma.invitation.count({ where: published }),
      this.prisma.invitation.aggregate({ where: published, _sum: { maxAttendees: true } }),
      this.prisma.rSVPResponse.aggregate({
        where: { invitation: published, status: RSVPStatus.CONFIRMED },
        _count: true,
        _sum: { confirmedCount: true },
      }),
      this.prisma.rSVPResponse.aggregate({
        where: { invitation: published, status: RSVPStatus.DECLINED },
        _count: true,
        _sum: { confirmedCount: true },
      }),
    ]);

    const closedReason = rsvpClosedReason(wedding);
    return {
      invitations: {
        published: invitations,
        confirmed: confirmed._count,
        declined: declined._count,
        pending: invitations - confirmed._count - declined._count,
      },
      people: {
        /** Seats on published invitations. */
        invited: invited._sum.maxAttendees ?? 0,
        /** People confirmed as coming. */
        confirmed: confirmed._sum.confirmedCount ?? 0,
      },
      window: {
        open: closedReason === null,
        closedReason,
        deadline: wedding.rsvpDeadline,
        required: wedding.rsvpRequired,
        timeZone: wedding.timeZone,
      },
    };
  }
}

/** The number of people to store, checked against the allowance from the database. */
function countFor(dto: SubmitRsvpDto, maxAttendees: number): number {
  if (dto.status === RSVPStatus.DECLINED) {
    if (dto.confirmedCount) {
      throw new BadRequestException('A declined RSVP cannot include people attending.');
    }
    return 0;
  }
  const n = dto.confirmedCount;
  if (n === undefined || n < 1) {
    throw new BadRequestException('Say how many people are coming (at least 1).');
  }
  if (n > maxAttendees) {
    throw new BadRequestException(
      `This invitation admits ${maxAttendees} ${maxAttendees === 1 ? 'person' : 'people'}; ` +
        `${n} cannot be confirmed.`,
    );
  }
  return n;
}

function clean(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}
