import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { parseInstant } from '@wedlink/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.types';
import { CreateEventDto, UpdateEventDto } from './dto/event.dto';

/**
 * Wedding events (ceremony, reception, ...). Every query is scoped by the
 * weddingId that WeddingAccessGuard verified; an eventId from the URL is only
 * ever looked up together with that weddingId, so an event belonging to
 * another wedding is reported as "not found".
 *
 * Times: stored as instants. A time sent without "Z" or an offset
 * ("2027-01-15T16:00") is wall-clock time in the wedding's time zone, never
 * the server's.
 *
 * TODO(slice 6, wedding team): assign entrance staff to specific events so
 * check-in can be limited to the events a staff member is assigned to.
 */
@Injectable()
export class EventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(weddingId: string) {
    return this.prisma.weddingEvent.findMany({
      where: { weddingId },
      orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async findOne(weddingId: string, eventId: string) {
    const event = await this.prisma.weddingEvent.findFirst({
      where: { id: eventId, weddingId },
    });
    if (!event) throw new NotFoundException('Event not found');
    return event;
  }

  async create(weddingId: string, actor: AuthUser, dto: CreateEventDto) {
    const tz = await this.timeZoneOf(weddingId);
    const startsAt = toInstant(dto.startsAt, tz, 'start');
    const endsAt = dto.endsAt ? toInstant(dto.endsAt, tz, 'end') : null;
    assertEndAfterStart(startsAt, endsAt);

    const event = await this.prisma.weddingEvent.create({
      data: {
        weddingId,
        name: dto.name.trim(),
        description: emptyToNull(dto.description),
        startsAt,
        endsAt,
        venueName: emptyToNull(dto.venueName),
        venueAddress: emptyToNull(dto.venueAddress),
        openToAllGuests: dto.openToAllGuests ?? false,
      },
    });
    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'EVENT_CREATED',
      target: event.id,
      metadata: { name: event.name },
    });
    return event;
  }

  async update(
    weddingId: string,
    eventId: string,
    actor: AuthUser,
    dto: UpdateEventDto,
  ) {
    const existing = await this.findOne(weddingId, eventId);
    const tz = await this.timeZoneOf(weddingId);

    const startsAt = dto.startsAt ? toInstant(dto.startsAt, tz, 'start') : existing.startsAt;
    const endsAt =
      dto.endsAt === undefined
        ? existing.endsAt
        : dto.endsAt === null
          ? null
          : toInstant(dto.endsAt, tz, 'end');
    assertEndAfterStart(startsAt, endsAt);

    const data: Record<string, unknown> = { startsAt, endsAt };
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.description !== undefined) data.description = emptyToNull(dto.description);
    if (dto.venueName !== undefined) data.venueName = emptyToNull(dto.venueName);
    if (dto.venueAddress !== undefined) data.venueAddress = emptyToNull(dto.venueAddress);
    if (dto.openToAllGuests !== undefined) data.openToAllGuests = dto.openToAllGuests;

    // updateMany with weddingId in the filter: the write itself can only
    // touch a row of the verified wedding.
    await this.prisma.weddingEvent.updateMany({
      where: { id: eventId, weddingId },
      data,
    });
    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'EVENT_UPDATED',
      target: eventId,
    });
    return this.findOne(weddingId, eventId);
  }

  /**
   * Delete an event. Invitation links to it are removed (cascade) and albums
   * tied to it are detached (set null). Refused once anyone has been checked
   * in, because check-in records are an append-only attendance trail and the
   * database would otherwise cascade-delete them.
   */
  async remove(weddingId: string, eventId: string, actor: AuthUser) {
    const event = await this.findOne(weddingId, eventId);

    await this.prisma.$transaction(async (tx) => {
      const checkIns = await tx.checkInRecord.count({
        where: { eventId, weddingId },
      });
      if (checkIns > 0) {
        throw new ConflictException(
          'This event already has check-in records and cannot be deleted.',
        );
      }
      const { count } = await tx.weddingEvent.deleteMany({
        where: { id: eventId, weddingId },
      });
      if (count === 0) throw new NotFoundException('Event not found');
    });

    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'EVENT_DELETED',
      target: eventId,
      metadata: { name: event.name },
    });
  }

  private async timeZoneOf(weddingId: string): Promise<string> {
    const w = await this.prisma.wedding.findUniqueOrThrow({
      where: { id: weddingId },
      select: { timeZone: true },
    });
    return w.timeZone;
  }
}

function toInstant(value: string, tz: string, which: 'start' | 'end'): Date {
  const d = parseInstant(value, tz);
  if (!d) throw new BadRequestException(`The ${which} time is not a valid date and time.`);
  return d;
}

function assertEndAfterStart(startsAt: Date, endsAt: Date | null) {
  if (endsAt && endsAt.getTime() <= startsAt.getTime()) {
    throw new BadRequestException('End time must be after the start time.');
  }
}

function emptyToNull(v: string | null | undefined): string | null {
  if (v === undefined || v === null) return null;
  const t = v.trim();
  return t === '' ? null : t;
}
