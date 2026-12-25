import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CHECKIN_LIMITS,
  CheckInResult,
  CheckinOutcome,
  InvitationStatus,
  RSVPStatus,
  WeddingStatus,
  extractInvitationToken,
} from '@wedlink/shared';
import { PrismaService } from '../prisma/prisma.service';
import { normalizePhone } from '../guests/guest-fields';
import { AdmitDto, CheckinTargetDto } from './dto/checkin.dto';

type Tx = Prisma.TransactionClient;

const invitationDetail = {
  id: true,
  token: true,
  displayName: true,
  type: true,
  status: true,
  maxAttendees: true,
  mainGuestMustAttend: true,
  allowDoorAddons: true,
  guest: {
    select: {
      firstName: true,
      lastName: true,
      displayName: true,
      category: { select: { name: true } },
    },
  },
  attendees: {
    where: { name: { not: null } },
    select: { id: true, name: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  events: { select: { eventId: true } },
  rsvp: { select: { status: true, confirmedCount: true } },
} satisfies Prisma.InvitationSelect;

type InvitationDetail = Prisma.InvitationGetPayload<{ select: typeof invitationDetail }>;

interface EventRef {
  id: string;
  name: string;
  openToAllGuests: boolean;
}

type Found =
  | { kind: 'UNKNOWN' }
  | { kind: 'WRONG_WEDDING' }
  | { kind: 'FOUND'; inv: InvitationDetail };

/** Outcome -> the CheckInRecord result stored for a refused admit attempt. */
const REJECTION_RESULT: Partial<Record<CheckinOutcome, CheckInResult>> = {
  REJECTED_REVOKED: CheckInResult.REJECTED_REVOKED,
  REJECTED_WRONG_EVENT: CheckInResult.REJECTED_WRONG_EVENT,
  ALREADY_CHECKED_IN: CheckInResult.REJECTED_ALLOWANCE_EXCEEDED,
  REJECTED_ALLOWANCE_EXCEEDED: CheckInResult.REJECTED_ALLOWANCE_EXCEEDED,
};

/**
 * Entrance check-in (spec §8). Every route is scoped to the wedding that
 * WeddingAccessGuard verified and to an event of that wedding.
 *
 * Safety when several staff scan at once: admit() locks the invitation row
 * (SELECT ... FOR UPDATE) and then re-checks status, event access and the
 * people already admitted before inserting anything. Concurrent admits for
 * the same invitation therefore run one after another and the allowance per
 * event can never be exceeded. Editing an invitation takes the same lock.
 *
 * Repeated scans: a used-up invitation answers ALREADY_CHECKED_IN and admits
 * nobody. A repeated admit request with the same requestId (double tap,
 * retry after a dropped connection) returns the first result.
 *
 * Records: CheckInRecord is the append-only attendance trail. One ADMITTED
 * row per person; one REJECTED_* row per refused admit attempt on an
 * invitation of this wedding. Verify never writes. Unknown codes and codes of
 * other weddings are not recorded (there is no invitation of this wedding to
 * attach them to). Raw tokens are never returned or stored in records.
 */
@Injectable()
export class CheckinService {
  constructor(private readonly prisma: PrismaService) {}

  /** Read-only preview of a scan or a manual-search pick. */
  async verify(weddingId: string, eventId: string, target: CheckinTargetDto) {
    return this.prisma.$transaction(async (tx) => {
      const event = await this.openEvent(tx, weddingId, eventId);
      const found = await this.find(tx, weddingId, target, false);
      if (found.kind !== 'FOUND') return this.notFound(tx, event, found.kind);
      return this.view(tx, weddingId, event, found.inv);
    });
  }

  /** Admit `count` people on one invitation, safely under concurrent scans. */
  async admit(weddingId: string, eventId: string, staffUserId: string, dto: AdmitDto) {
    return this.prisma.$transaction(async (tx) => {
      const event = await this.openEvent(tx, weddingId, eventId);
      const found = await this.find(tx, weddingId, dto, true);
      if (found.kind !== 'FOUND') return this.notFound(tx, event, found.kind);
      const inv = found.inv;

      if (dto.requestId) {
        const prior = await tx.checkInRecord.findMany({
          where: {
            invitationId: inv.id,
            eventId,
            metadata: { path: ['requestId'], equals: dto.requestId },
          },
          select: { result: true, metadata: true },
        });
        if (prior.length) {
          const view = await this.view(tx, weddingId, event, inv);
          const admittedNow = prior.filter((p) => p.result === CheckInResult.ADMITTED).length;
          const outcome = (prior[0].metadata as { outcome?: CheckinOutcome } | null)?.outcome;
          return {
            ...view,
            outcome: admittedNow ? 'ADMITTED' : (outcome ?? view.outcome),
            message: admittedNow
              ? `Already recorded: ${admittedNow} admitted by this request.`
              : view.message,
            admittedNow,
            replayed: true,
          };
        }
      }

      const before = await this.view(tx, weddingId, event, inv);
      const meta = { requestId: dto.requestId ?? null, requested: dto.count };

      if (before.outcome !== 'VALID') {
        await this.recordRejection(tx, weddingId, eventId, inv.id, staffUserId, before.outcome, meta);
        return { ...before, admittedNow: 0, replayed: false };
      }

      const { remaining, admitted } = before.invitation!;
      if (inv.mainGuestMustAttend && admitted === 0 && dto.mainGuestPresent !== true) {
        throw new BadRequestException(
          `${inv.displayName} must be among the first to enter. Confirm they are here.`,
        );
      }
      if (dto.count > remaining) {
        await this.recordRejection(
          tx, weddingId, eventId, inv.id, staffUserId, 'REJECTED_ALLOWANCE_EXCEEDED', meta,
        );
        return {
          ...before,
          outcome: 'REJECTED_ALLOWANCE_EXCEEDED' as CheckinOutcome,
          message: `Only ${remaining} of ${inv.maxAttendees} can still enter; ${dto.count} were requested.`,
          admittedNow: 0,
          replayed: false,
        };
      }

      const entries = matchNames(dto, inv, before.invitation!.attendees);
      await tx.checkInRecord.createMany({
        data: Array.from({ length: dto.count }, (_, i) => ({
          weddingId,
          eventId,
          invitationId: inv.id,
          staffUserId,
          result: CheckInResult.ADMITTED,
          attendeeRef: entries[i]?.seatId ?? null,
          metadata: {
            ...meta,
            outcome: 'ADMITTED',
            ...(entries[i] ? { name: entries[i].name, doorAddition: !entries[i].seatId } : {}),
          },
        })),
      });
      const seatIds = entries.flatMap((e) => (e.seatId ? [e.seatId] : []));
      if (seatIds.length) {
        await tx.invitationAttendee.updateMany({
          where: { id: { in: seatIds }, invitationId: inv.id, checkedInAt: null },
          data: { checkedInAt: new Date() },
        });
      }

      const after = await this.view(tx, weddingId, event, inv);
      return {
        ...after,
        outcome: 'ADMITTED' as CheckinOutcome,
        message: `Admitted ${dto.count}. ${
          after.invitation!.remaining
            ? `${after.invitation!.remaining} more can enter on this invitation.`
            : 'Everyone on this invitation is now in.'
        }`,
        admittedNow: dto.count,
        replayed: false,
      };
    });
  }

  /**
   * Manual fallback when a code cannot be scanned: search this wedding's
   * invitations by invitation name, guest name, listed attendee or phone.
   */
  async manualSearch(weddingId: string, eventId: string, query: string) {
    const event = await this.openEvent(this.prisma, weddingId, eventId);
    const words = query.trim().split(/\s+/).filter(Boolean).slice(0, 5);
    if (!words.length || query.trim().length < CHECKIN_LIMITS.searchMin) {
      throw new BadRequestException(`Type at least ${CHECKIN_LIMITS.searchMin} characters.`);
    }
    const where: Prisma.InvitationWhereInput = {
      weddingId,
      AND: words.map((w) => {
        const or: Prisma.InvitationWhereInput[] = [
          { displayName: { contains: w, mode: 'insensitive' } },
          { guest: { firstName: { contains: w, mode: 'insensitive' } } },
          { guest: { lastName: { contains: w, mode: 'insensitive' } } },
          { guest: { displayName: { contains: w, mode: 'insensitive' } } },
          { attendees: { some: { name: { contains: w, mode: 'insensitive' } } } },
        ];
        const phone = normalizePhone(w);
        if (phone && /\d{3,}/.test(phone)) or.push({ guest: { phone: { contains: phone } } });
        return { OR: or };
      }),
    };
    const rows = await this.prisma.invitation.findMany({
      where,
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: CHECKIN_LIMITS.searchResults,
      select: invitationDetail,
    });
    const counts = await this.prisma.checkInRecord.groupBy({
      by: ['invitationId'],
      where: { eventId, result: CheckInResult.ADMITTED, invitationId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    const admitted = new Map(counts.map((c) => [c.invitationId, c._count._all]));
    return {
      data: rows.map((r) => ({
        id: r.id,
        displayName: r.displayName,
        guestName: guestName(r.guest),
        category: r.guest.category?.name ?? null,
        status: r.status,
        type: r.type,
        maxAttendees: r.maxAttendees,
        admitted: admitted.get(r.id) ?? 0,
        invitedToEvent: event.openToAllGuests || r.events.some((e) => e.eventId === eventId),
        attendeeNames: r.attendees.flatMap((a) => (a.name ? [a.name] : [])),
        rsvp: r.rsvp,
      })),
      limited: rows.length === CHECKIN_LIMITS.searchResults,
    };
  }

  /** Live door figures for one event (any member with CHECKIN_SCAN). */
  async status(weddingId: string, eventId: string) {
    const event = await this.findEvent(this.prisma, weddingId, eventId);
    return this.figures(weddingId, event);
  }

  /** Attendance report and audit trail for one event (REPORTS_VIEW). */
  async attendanceReport(weddingId: string, eventId: string) {
    const event = await this.findEvent(this.prisma, weddingId, eventId);
    const [figures, rejections, rows] = await Promise.all([
      this.figures(weddingId, event),
      this.prisma.checkInRecord.groupBy({
        by: ['result'],
        where: { weddingId, eventId, result: { not: CheckInResult.ADMITTED } },
        _count: { _all: true },
      }),
      this.prisma.checkInRecord.findMany({
        where: { weddingId, eventId },
        orderBy: [{ checkedInAt: 'desc' }, { id: 'desc' }],
        take: CHECKIN_LIMITS.reportRows,
        select: {
          id: true,
          checkedInAt: true,
          result: true,
          metadata: true,
          invitation: { select: { id: true, displayName: true } },
          staff: { select: { name: true } },
        },
      }),
    ]);
    return {
      ...figures,
      rejections: Object.fromEntries(rejections.map((r) => [r.result, r._count._all])),
      records: rows.map((r) => {
        const m = (r.metadata ?? {}) as { name?: string; doorAddition?: boolean; outcome?: string };
        return {
          id: r.id,
          at: r.checkedInAt,
          result: r.result,
          outcome: m.outcome ?? r.result,
          invitationId: r.invitation.id,
          displayName: r.invitation.displayName,
          name: m.name ?? null,
          doorAddition: m.doorAddition ?? false,
          staffName: r.staff.name,
        };
      }),
      limited: rows.length === CHECKIN_LIMITS.reportRows,
    };
  }

  // ── helpers ──

  private async findEvent(db: Tx, weddingId: string, eventId: string) {
    const event = await db.weddingEvent.findFirst({
      where: { id: eventId, weddingId },
      select: { id: true, name: true, openToAllGuests: true, startsAt: true },
    });
    if (!event) throw new NotFoundException('Event not found');
    return event;
  }

  /** The event, provided the wedding still accepts check-ins. */
  private async openEvent(db: Tx, weddingId: string, eventId: string) {
    const wedding = await db.wedding.findUniqueOrThrow({
      where: { id: weddingId },
      select: { status: true },
    });
    if (wedding.status === WeddingStatus.ARCHIVED || wedding.status === WeddingStatus.SUSPENDED) {
      throw new ConflictException('Check-in is closed for this wedding.');
    }
    return this.findEvent(db, weddingId, eventId);
  }

  /**
   * Resolve the invitation. With `lock`, the row is locked for the rest of
   * the transaction, and only once it is known to belong to this wedding.
   */
  private async find(tx: Tx, weddingId: string, target: CheckinTargetDto, lock: boolean): Promise<Found> {
    const code = target.code?.trim();
    if (!!code === !!target.invitationId) {
      throw new BadRequestException('Send either the scanned code or an invitationId.');
    }

    let id: string;
    let token: string | null = null;
    if (code) {
      token = extractInvitationToken(code);
      if (!token) return { kind: 'UNKNOWN' };
      const row = await tx.invitation.findUnique({
        where: { token },
        select: { id: true, weddingId: true },
      });
      if (!row) return { kind: 'UNKNOWN' };
      if (row.weddingId !== weddingId) return { kind: 'WRONG_WEDDING' };
      id = row.id;
    } else {
      id = target.invitationId!;
    }

    if (lock) {
      await tx.$queryRaw`
        SELECT id FROM "Invitation"
        WHERE id = ${id} AND "weddingId" = ${weddingId}
        FOR UPDATE`;
    }
    const inv = await tx.invitation.findFirst({ where: { id, weddingId }, select: invitationDetail });
    // A token regenerated while we waited for the lock no longer matches.
    if (!inv || (token && inv.token !== token)) {
      if (code) return { kind: 'UNKNOWN' };
      throw new NotFoundException('Invitation not found');
    }
    return { kind: 'FOUND', inv };
  }

  private async notFound(tx: Tx, event: EventRef, kind: 'UNKNOWN' | 'WRONG_WEDDING') {
    return {
      outcome: (kind === 'UNKNOWN' ? 'REJECTED_UNKNOWN' : 'REJECTED_WRONG_WEDDING') as CheckinOutcome,
      message:
        kind === 'UNKNOWN'
          ? 'Not a valid invitation, or its link was replaced. Do not admit; use manual search or ask for the current invitation.'
          : 'This invitation belongs to a different wedding. Do not admit.',
      event: { id: event.id, name: event.name },
      invitation: null,
      lastCheckIn: null,
      eventTotals: await this.eventTotals(tx, event.id),
      admittedNow: 0,
      replayed: false,
    };
  }

  /** Current state of an invitation at this event, and what staff should do. */
  private async view(tx: Tx, weddingId: string, event: EventRef, inv: InvitationDetail) {
    const linked = inv.events.map((e) => e.eventId);
    const [records, allowedEvents, eventTotals] = await Promise.all([
      tx.checkInRecord.findMany({
        where: { invitationId: inv.id, eventId: event.id, result: CheckInResult.ADMITTED },
        orderBy: [{ checkedInAt: 'desc' }, { id: 'desc' }],
        select: { attendeeRef: true, checkedInAt: true, metadata: true, staff: { select: { name: true } } },
      }),
      tx.weddingEvent.findMany({
        where: { weddingId, OR: [{ openToAllGuests: true }, { id: { in: linked } }] },
        orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
        select: { name: true },
      }),
      this.eventTotals(tx, event.id),
    ]);

    const admitted = records.length;
    const remaining = Math.max(0, inv.maxAttendees - admitted);
    const inSeats = new Set(records.flatMap((r) => (r.attendeeRef ? [r.attendeeRef] : [])));
    const doorNames = records.flatMap((r) => {
      const m = r.metadata as { name?: string; doorAddition?: boolean } | null;
      return m?.doorAddition && m.name ? [m.name] : [];
    });
    const invitedHere = event.openToAllGuests || linked.includes(event.id);

    let outcome: CheckinOutcome;
    let message: string;
    if (inv.status !== InvitationStatus.PUBLISHED) {
      outcome = 'REJECTED_REVOKED';
      message =
        inv.status === InvitationStatus.REVOKED
          ? 'This invitation was revoked. Do not admit.'
          : 'This invitation has not been published. Do not admit; ask an organizer.';
    } else if (!invitedHere) {
      outcome = 'REJECTED_WRONG_EVENT';
      message = allowedEvents.length
        ? `Not invited to ${event.name}. Valid for: ${allowedEvents.map((e) => e.name).join(', ')}.`
        : `Not invited to ${event.name}.`;
    } else if (remaining === 0) {
      outcome = 'ALREADY_CHECKED_IN';
      message =
        inv.maxAttendees === 1
          ? 'Already checked in.'
          : `Already checked in: all ${inv.maxAttendees} have entered.`;
    } else {
      outcome = 'VALID';
      message =
        admitted === 0
          ? `Valid. ${remaining} ${remaining === 1 ? 'person' : 'people'} can enter.`
          : `Valid. ${admitted} already in; ${remaining} more can enter.`;
    }

    return {
      outcome,
      message,
      event: { id: event.id, name: event.name },
      invitation: {
        id: inv.id,
        displayName: inv.displayName,
        guestName: guestName(inv.guest),
        category: inv.guest.category?.name ?? null,
        status: inv.status,
        type: inv.type,
        maxAttendees: inv.maxAttendees,
        mainGuestMustAttend: inv.mainGuestMustAttend,
        allowDoorAddons: inv.allowDoorAddons,
        attendees: inv.attendees.map((a) => ({
          id: a.id,
          name: a.name as string,
          checkedIn: inSeats.has(a.id),
        })),
        doorNames,
        rsvp: inv.rsvp,
        admitted,
        remaining,
        allowedEvents: allowedEvents.map((e) => e.name),
      },
      lastCheckIn: records[0] ? { at: records[0].checkedInAt, staffName: records[0].staff.name } : null,
      eventTotals,
      admittedNow: 0,
      replayed: false,
    };
  }

  private async recordRejection(
    tx: Tx,
    weddingId: string,
    eventId: string,
    invitationId: string,
    staffUserId: string,
    outcome: CheckinOutcome,
    meta: Record<string, unknown>,
  ) {
    const result = REJECTION_RESULT[outcome];
    if (!result) return;
    await tx.checkInRecord.create({
      data: { weddingId, eventId, invitationId, staffUserId, result, metadata: { ...meta, outcome } },
    });
  }

  private async eventTotals(db: Tx, eventId: string) {
    const admitted = await db.checkInRecord.count({
      where: { eventId, result: CheckInResult.ADMITTED },
    });
    return { admitted };
  }

  /** Expected and admitted figures for an event (published invitations only). */
  private async figures(weddingId: string, event: EventRef & { startsAt: Date }) {
    const invited: Prisma.InvitationWhereInput = {
      weddingId,
      status: InvitationStatus.PUBLISHED,
      ...(event.openToAllGuests ? {} : { events: { some: { eventId: event.id } } }),
    };
    const [admitted, invitationsIn, seats, rsvp] = await Promise.all([
      this.prisma.checkInRecord.count({
        where: { weddingId, eventId: event.id, result: CheckInResult.ADMITTED },
      }),
      this.prisma.checkInRecord.groupBy({
        by: ['invitationId'],
        where: { weddingId, eventId: event.id, result: CheckInResult.ADMITTED },
      }),
      this.prisma.invitation.aggregate({ where: invited, _count: true, _sum: { maxAttendees: true } }),
      this.prisma.rSVPResponse.aggregate({
        where: { invitation: invited, status: RSVPStatus.CONFIRMED },
        _sum: { confirmedCount: true },
      }),
    ]);
    return {
      event: { id: event.id, name: event.name, startsAt: event.startsAt },
      admitted,
      invitationsCheckedIn: invitationsIn.length,
      invitations: seats._count,
      seats: seats._sum.maxAttendees ?? 0,
      rsvpConfirmed: rsvp._sum.confirmedCount ?? 0,
    };
  }
}

/**
 * Pair the typed names with the invitation's listed seats. Names not on the
 * invitation are door additions, allowed only with allowDoorAddons.
 */
function matchNames(
  dto: AdmitDto,
  inv: InvitationDetail,
  seats: { id: string; name: string; checkedIn: boolean }[],
): { name: string; seatId: string | null }[] {
  const names = (dto.names ?? []).map((n) => n.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (names.length > dto.count) {
    throw new BadRequestException(`${names.length} names were given for ${dto.count} people.`);
  }
  const seen = new Set<string>();
  return names.map((name) => {
    const key = name.toLowerCase();
    if (seen.has(key)) throw new BadRequestException(`${name} is listed twice.`);
    seen.add(key);
    const seat = seats.find((s) => s.name.toLowerCase() === key);
    if (seat?.checkedIn) throw new ConflictException(`${seat.name} has already checked in for this event.`);
    if (!seat && !inv.allowDoorAddons) {
      throw new BadRequestException(`${name} is not listed on this invitation, and door additions are not allowed.`);
    }
    return { name: seat?.name ?? name, seatId: seat?.id ?? null };
  });
}

function guestName(g: { firstName: string; lastName: string | null; displayName: string | null }) {
  return g.displayName || [g.firstName, g.lastName].filter(Boolean).join(' ');
}
