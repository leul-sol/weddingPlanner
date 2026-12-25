import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { InvitationStatus, InvitationType, QR_PNG_SIZE, ShareChannel } from '@wedlink/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthUser } from '../auth/auth.types';
import { generateOpaqueToken } from '../common/crypto.util';
import { clean, normalizePhone } from '../guests/guest-fields';
import {
  BulkCreateInvitationsDto,
  CreateInvitationDto,
  ListInvitationsQueryDto,
  UpdateInvitationDto,
} from './dto/invitation.dto';
import { qrPng, qrSvg } from './qr';
import { assertPublicToken, loadPublicInvitation } from './public-invitation';

/** Links and named attendees, loaded with every invitation. */
const invitationRelations = {
  events: { select: { eventId: true } },
  // Older rows may hold unnamed placeholder slots; only names are shown.
  attendees: {
    where: { name: { not: null } },
    select: { name: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  // The guest's answer, if any (slice 4).
  rsvp: {
    select: {
      status: true,
      confirmedCount: true,
      dietaryNotes: true,
      accessibility: true,
      respondedAt: true,
    },
  },
} satisfies Prisma.InvitationInclude;

const guestSummary = {
  id: true,
  firstName: true,
  lastName: true,
  displayName: true,
  phone: true,
  email: true,
  category: { select: { id: true, name: true } },
} satisfies Prisma.GuestSelect;

type InvitationWithRelations = Prisma.InvitationGetPayload<{
  include: typeof invitationRelations;
}>;

interface WeddingNames {
  groomName: string;
  brideName: string;
}

/** Allowance settings that depend on each other (see resolveShape). */
interface Shape {
  type: InvitationType;
  maxAttendees: number;
  mainGuestMustAttend: boolean;
  allowDoorAddons: boolean;
  attendeeNames: string[];
}

/**
 * Invitations + QR codes (spec §5.4, §5.5, §8.1).
 *
 * Isolation: every query and write is filtered by the weddingId that
 * WeddingAccessGuard verified. Guest and event ids from the client are only
 * accepted after they are found inside that wedding (otherwise 404), and
 * writes use updateMany/deleteMany with weddingId in the filter.
 *
 * Tokens: 256-bit random (generateOpaqueToken), unique in the database,
 * never derived from guest data. The token is never returned on its own; the
 * API returns only the public URL, and only while the invitation is not
 * revoked. Audit entries never contain it.
 *
 * Status: DRAFT -> PUBLISHED -> REVOKED; unpublish returns to DRAFT; REVOKED
 * is final. Transitions are single conditional UPDATEs, so two concurrent
 * requests can never both move the same invitation.
 */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Guests of the wedding with their invitation (or null), plus status counts. */
  async list(weddingId: string, q: ListInvitationsQueryDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;

    const where: Prisma.GuestWhereInput = { weddingId };
    if (q.status === 'NONE') where.invitation = { is: null };
    else if (q.status) where.invitation = { is: { status: q.status } };

    const words = (q.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5);
    if (words.length) {
      where.AND = words.map((w) => {
        const or: Prisma.GuestWhereInput[] = [
          { firstName: { contains: w, mode: 'insensitive' } },
          { lastName: { contains: w, mode: 'insensitive' } },
          { displayName: { contains: w, mode: 'insensitive' } },
          { email: { contains: w.toLowerCase() } },
          { invitation: { is: { displayName: { contains: w, mode: 'insensitive' } } } },
        ];
        const phone = normalizePhone(w);
        if (phone && /\d/.test(phone)) or.push({ phone: { contains: phone } });
        return { OR: or };
      });
    }

    const [total, rows, guests, draft, published, revoked, wedding] = await this.prisma.$transaction([
      this.prisma.guest.count({ where }),
      this.prisma.guest.findMany({
        where,
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { ...guestSummary, invitation: { include: invitationRelations } },
      }),
      this.prisma.guest.count({ where: { weddingId } }),
      this.prisma.invitation.count({ where: { weddingId, status: InvitationStatus.DRAFT } }),
      this.prisma.invitation.count({ where: { weddingId, status: InvitationStatus.PUBLISHED } }),
      this.prisma.invitation.count({ where: { weddingId, status: InvitationStatus.REVOKED } }),
      this.prisma.wedding.findUniqueOrThrow({
        where: { id: weddingId },
        select: { groomName: true, brideName: true },
      }),
    ]);

    return {
      data: rows.map(({ invitation, ...guest }) => ({
        guest,
        invitation: invitation ? this.view(invitation, wedding, guest.phone) : null,
      })),
      pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) },
      counts: {
        guests,
        notInvited: guests - draft - published - revoked,
        draft,
        published,
        revoked,
      },
    };
  }

  async findOne(weddingId: string, invitationId: string) {
    const inv = await this.prisma.invitation.findFirst({
      where: { id: invitationId, weddingId },
      include: { ...invitationRelations, guest: { select: guestSummary } },
    });
    if (!inv) throw new NotFoundException('Invitation not found');
    const wedding = await this.weddingNames(weddingId);
    return { ...this.view(inv, wedding, inv.guest.phone), guest: inv.guest };
  }

  async create(weddingId: string, actor: AuthUser, dto: CreateInvitationDto) {
    const shape = resolveShape(dto);

    const id = await this.prisma.$transaction(async (tx) => {
      const guest = await tx.guest.findFirst({
        where: { id: dto.guestId, weddingId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          displayName: true,
          invitation: { select: { id: true } },
        },
      });
      if (!guest) throw new NotFoundException('Guest not found');
      if (guest.invitation) throw new ConflictException('This guest already has an invitation.');
      const eventIds = await checkEvents(tx, weddingId, dto.eventIds);

      const created = await tx.invitation
        .create({
          data: {
            weddingId,
            guestId: guest.id,
            type: shape.type,
            displayName: clean(dto.displayName) ?? defaultDisplayName(guest),
            token: generateOpaqueToken(),
            maxAttendees: shape.maxAttendees,
            mainGuestMustAttend: shape.mainGuestMustAttend,
            allowDoorAddons: shape.allowDoorAddons,
            personalMessage: clean(dto.personalMessage),
            status: InvitationStatus.DRAFT,
            events: { create: eventIds.map((eventId) => ({ eventId })) },
            attendees: { create: shape.attendeeNames.map((name) => ({ name })) },
          },
          select: { id: true },
        })
        .catch(alreadyInvited);
      return created.id;
    });

    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'INVITATION_CREATED',
      target: id,
      metadata: { guestId: dto.guestId, type: shape.type, maxAttendees: shape.maxAttendees },
    });
    return this.findOne(weddingId, id);
  }

  /**
   * One DRAFT invitation per selected guest, with the same type, allowance
   * and events. Guests who already have an invitation are skipped. If any id
   * is not a guest of this wedding, nothing is created.
   */
  async bulkCreate(weddingId: string, actor: AuthUser, dto: BulkCreateInvitationsDto) {
    const shape = resolveShape(dto);

    const result = await this.prisma.$transaction(async (tx) => {
      const guests = await tx.guest.findMany({
        where: { id: { in: dto.guestIds }, weddingId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          displayName: true,
          invitation: { select: { id: true } },
        },
      });
      if (guests.length !== dto.guestIds.length) {
        throw new NotFoundException('One or more guests were not found in this wedding.');
      }
      const eventIds = await checkEvents(tx, weddingId, dto.eventIds);

      const toCreate = guests.filter((g) => !g.invitation);
      const created = await tx.invitation.createManyAndReturn({
        data: toCreate.map((g) => ({
          weddingId,
          guestId: g.id,
          type: shape.type,
          displayName: defaultDisplayName(g),
          token: generateOpaqueToken(),
          maxAttendees: shape.maxAttendees,
          mainGuestMustAttend: shape.mainGuestMustAttend,
          allowDoorAddons: shape.allowDoorAddons,
          status: InvitationStatus.DRAFT,
        })),
        // A guest invited by a concurrent request is skipped, not an error.
        skipDuplicates: true,
        select: { id: true, guestId: true },
      });
      if (eventIds.length && created.length) {
        await tx.invitationEvent.createMany({
          data: created.flatMap((inv) => eventIds.map((eventId) => ({ invitationId: inv.id, eventId }))),
        });
      }
      return created;
    });

    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'INVITATIONS_BULK_CREATED',
      metadata: { requested: dto.guestIds.length, created: result.length, type: shape.type },
    });
    return {
      created: result.length,
      skipped: dto.guestIds.length - result.length,
      invitationIds: result.map((r) => r.id),
    };
  }

  /** Change type, allowance, names, events or texts. Revoked invitations are frozen. */
  async update(
    weddingId: string,
    invitationId: string,
    actor: AuthUser,
    dto: UpdateInvitationDto,
  ) {
    const changed = await this.prisma.$transaction(async (tx) => {
      // Lock the row so a concurrent revoke or check-in cannot interleave.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Invitation"
        WHERE id = ${invitationId} AND "weddingId" = ${weddingId}
        FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException('Invitation not found');

      const existing = await tx.invitation.findFirstOrThrow({
        where: { id: invitationId, weddingId },
        include: { attendees: { select: { name: true, checkedInAt: true } } },
      });
      if (existing.status === InvitationStatus.REVOKED) {
        throw new ConflictException('This invitation was revoked and can no longer be changed.');
      }

      const current: Shape = {
        type: existing.type as InvitationType,
        maxAttendees: existing.maxAttendees,
        mainGuestMustAttend: existing.mainGuestMustAttend,
        allowDoorAddons: existing.allowDoorAddons,
        attendeeNames: existing.attendees.flatMap((a) => (a.name ? [a.name] : [])),
      };
      const shape = resolveShape(dto, current);
      if (shape.maxAttendees < current.maxAttendees) {
        await assertAllowanceCovers(tx, invitationId, shape.maxAttendees);
      }

      const data: Prisma.InvitationUncheckedUpdateManyInput = {
        type: shape.type,
        maxAttendees: shape.maxAttendees,
        mainGuestMustAttend: shape.mainGuestMustAttend,
        allowDoorAddons: shape.allowDoorAddons,
      };
      if (dto.displayName !== undefined) {
        const name = clean(dto.displayName);
        if (!name) throw new BadRequestException('Display name is required.');
        data.displayName = name;
      }
      if (dto.personalMessage !== undefined) data.personalMessage = clean(dto.personalMessage);

      const namesChanged =
        shape.attendeeNames.length !== current.attendeeNames.length ||
        shape.attendeeNames.some((n, i) => n !== current.attendeeNames[i]);
      if (namesChanged) {
        if (existing.attendees.some((a) => a.checkedInAt)) {
          throw new ConflictException(
            'Someone on this invitation has already checked in, so the names cannot be changed.',
          );
        }
        await tx.invitationAttendee.deleteMany({ where: { invitationId } });
        if (shape.attendeeNames.length) {
          await tx.invitationAttendee.createMany({
            data: shape.attendeeNames.map((name) => ({ invitationId, name })),
          });
        }
      }

      if (dto.eventIds !== undefined) {
        const eventIds = await checkEvents(tx, weddingId, dto.eventIds);
        await tx.invitationEvent.deleteMany({ where: { invitationId } });
        if (eventIds.length) {
          await tx.invitationEvent.createMany({
            data: eventIds.map((eventId) => ({ invitationId, eventId })),
          });
        }
      }

      await tx.invitation.updateMany({ where: { id: invitationId, weddingId }, data });
      return [...Object.keys(dto)];
    });

    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'INVITATION_UPDATED',
      target: invitationId,
      metadata: { fields: changed },
    });
    return this.findOne(weddingId, invitationId);
  }

  /** DRAFT -> PUBLISHED. Publishing an already published invitation changes nothing. */
  async publish(weddingId: string, invitationId: string, actor: AuthUser) {
    const { count } = await this.prisma.invitation.updateMany({
      where: { id: invitationId, weddingId, status: InvitationStatus.DRAFT },
      data: { status: InvitationStatus.PUBLISHED, publishedAt: new Date() },
    });
    if (count === 0) {
      const status = await this.statusOf(weddingId, invitationId);
      if (status === InvitationStatus.REVOKED) {
        throw new ConflictException('This invitation was revoked and cannot be published again.');
      }
      return this.findOne(weddingId, invitationId);
    }
    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'INVITATION_PUBLISHED',
      target: invitationId,
    });
    return this.findOne(weddingId, invitationId);
  }

  /** PUBLISHED -> DRAFT. The token stays the same; the link works again once republished. */
  async unpublish(weddingId: string, invitationId: string, actor: AuthUser) {
    const { count } = await this.prisma.invitation.updateMany({
      where: { id: invitationId, weddingId, status: InvitationStatus.PUBLISHED },
      data: { status: InvitationStatus.DRAFT, publishedAt: null },
    });
    if (count === 0) {
      const status = await this.statusOf(weddingId, invitationId);
      if (status === InvitationStatus.REVOKED) {
        throw new ConflictException('This invitation was revoked and cannot be changed.');
      }
      return this.findOne(weddingId, invitationId);
    }
    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'INVITATION_UNPUBLISHED',
      target: invitationId,
    });
    return this.findOne(weddingId, invitationId);
  }

  /**
   * Revoke for good (status REVOKED, revokedAt). Check-in must reject revoked
   * invitations (test Scenario 4). Revoking twice changes nothing.
   */
  async revoke(weddingId: string, invitationId: string, actor: AuthUser) {
    const { count } = await this.prisma.invitation.updateMany({
      where: { id: invitationId, weddingId, status: { not: InvitationStatus.REVOKED } },
      data: { status: InvitationStatus.REVOKED, revokedAt: new Date() },
    });
    if (count === 0) {
      await this.statusOf(weddingId, invitationId); // 404 if missing
      return this.findOne(weddingId, invitationId);
    }
    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'INVITATION_REVOKED',
      target: invitationId,
    });
    return this.findOne(weddingId, invitationId);
  }

  /**
   * Replace the token. The old one stops matching at once because it no
   * longer exists anywhere: links, QR codes and (later) check-in all look the
   * invitation up by token.
   */
  async regenerateToken(weddingId: string, invitationId: string, actor: AuthUser) {
    const { count } = await this.prisma.invitation.updateMany({
      where: { id: invitationId, weddingId, status: { not: InvitationStatus.REVOKED } },
      data: { token: generateOpaqueToken() },
    });
    if (count === 0) {
      await this.statusOf(weddingId, invitationId); // 404 if missing
      throw new ConflictException('This invitation was revoked; its link cannot be renewed.');
    }
    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'INVITATION_TOKEN_REGENERATED',
      target: invitationId,
    });
    return this.findOne(weddingId, invitationId);
  }

  /**
   * Record that the organizer shared the link (copy, WhatsApp, Telegram).
   * Only published invitations can be shared. Nothing is sent by WedLink and
   * nothing is marked delivered (spec §14).
   */
  async share(
    weddingId: string,
    invitationId: string,
    actor: AuthUser,
    channel: ShareChannel,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.invitation.updateMany({
        where: { id: invitationId, weddingId, status: InvitationStatus.PUBLISHED },
        data: { lastSharedAt: new Date(), shareCount: { increment: 1 } },
      });
      if (count === 0) {
        const inv = await tx.invitation.findFirst({
          where: { id: invitationId, weddingId },
          select: { status: true },
        });
        if (!inv) throw new NotFoundException('Invitation not found');
        throw new ConflictException(
          inv.status === InvitationStatus.REVOKED
            ? 'This invitation was revoked and cannot be shared.'
            : 'Publish the invitation before sharing it.',
        );
      }
      await this.notifications.recordLinkShared(
        { weddingId, invitationId, channel, actorUserId: actor.id },
        tx,
      );
    });
    return this.findOne(weddingId, invitationId);
  }

  /**
   * QR code holding only the public URL. Rendered on each request, never
   * stored. Drafts get one too, so organizers can preview before publishing.
   */
  async qrCode(
    weddingId: string,
    invitationId: string,
    format: 'png' | 'svg',
    size: number = QR_PNG_SIZE.default,
  ) {
    const inv = await this.prisma.invitation.findFirst({
      where: { id: invitationId, weddingId },
      select: { token: true, status: true, displayName: true },
    });
    if (!inv) throw new NotFoundException('Invitation not found');
    if (inv.status === InvitationStatus.REVOKED) {
      throw new ConflictException('This invitation was revoked and has no QR code.');
    }
    const url = this.notifications.buildShareLink(inv.token);
    const slug =
      inv.displayName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'guest';
    return format === 'png'
      ? { body: qrPng(url, size), contentType: 'image/png', fileName: `invitation-${slug}.png` }
      : {
          body: Buffer.from(qrSvg(url), 'utf8'),
          contentType: 'image/svg+xml; charset=utf-8',
          fileName: `invitation-${slug}.svg`,
        };
  }

  /**
   * PUBLIC (§5.5): the guest invitation page, resolved by the opaque token.
   * Only published invitations of a visible wedding, and only presentational
   * fields; see public-invitation.ts. Always reads live data, so wedding and
   * event edits show on the published invitation at once.
   */
  getByPublicToken(token: string) {
    return loadPublicInvitation(this.prisma, token);
  }

  /**
   * PUBLIC: the guest's own QR code, to show at the entrance. Same image as
   * the organizer's (the public URL only), and only while the invitation
   * opens: drafts, revoked and replaced links get the same 404 as the page.
   */
  async publicQrCode(token: string, format: 'png' | 'svg', size: number = QR_PNG_SIZE.default) {
    await assertPublicToken(this.prisma, token);
    const url = this.notifications.buildShareLink(token);
    return format === 'png'
      ? { body: qrPng(url, size), contentType: 'image/png', fileName: 'wedding-invitation-qr.png' }
      : {
          body: Buffer.from(qrSvg(url), 'utf8'),
          contentType: 'image/svg+xml; charset=utf-8',
          fileName: 'wedding-invitation-qr.svg',
        };
  }

  // ── helpers ──

  private async statusOf(weddingId: string, invitationId: string) {
    const inv = await this.prisma.invitation.findFirst({
      where: { id: invitationId, weddingId },
      select: { status: true },
    });
    if (!inv) throw new NotFoundException('Invitation not found');
    return inv.status as InvitationStatus;
  }

  private weddingNames(weddingId: string): Promise<WeddingNames> {
    return this.prisma.wedding.findUniqueOrThrow({
      where: { id: weddingId },
      select: { groomName: true, brideName: true },
    });
  }

  /** API shape: no raw token; a public URL unless revoked; share links once published. */
  private view(inv: InvitationWithRelations, wedding: WeddingNames, phone: string | null) {
    const { token, events, attendees, ...rest } = inv;
    const publicUrl =
      inv.status === InvitationStatus.REVOKED ? null : this.notifications.buildShareLink(token);
    const message =
      `Dear ${inv.displayName}, you are warmly invited to the wedding of ` +
      `${wedding.groomName} & ${wedding.brideName}. Open your invitation here:`;
    return {
      ...rest,
      eventIds: events.map((e) => e.eventId),
      attendeeNames: attendees.flatMap((a) => (a.name ? [a.name] : [])),
      publicUrl,
      share:
        publicUrl && inv.status === InvitationStatus.PUBLISHED
          ? this.notifications.buildShareUrls(publicUrl, message, phone)
          : null,
    };
  }
}

/**
 * Combine the requested settings with the stored ones and apply the
 * allowance rules: an individual invitation admits exactly one person; a
 * group admits maxAttendees (at least 1) and lists at most that many names.
 */
function resolveShape(
  input: {
    type?: InvitationType;
    maxAttendees?: number;
    mainGuestMustAttend?: boolean;
    allowDoorAddons?: boolean;
    attendeeNames?: string[];
  },
  current?: Shape,
): Shape {
  const type = input.type ?? current?.type ?? InvitationType.INDIVIDUAL;
  const sentNames = input.attendeeNames?.map((n) => n.trim()).filter(Boolean);

  if (type === InvitationType.INDIVIDUAL) {
    if (input.maxAttendees !== undefined && input.maxAttendees !== 1) {
      throw new BadRequestException(
        'An individual invitation admits exactly one person. Use a group invitation for more.',
      );
    }
    if (sentNames?.length) {
      throw new BadRequestException('Attendee names can only be listed on a group invitation.');
    }
    return {
      type,
      maxAttendees: 1,
      mainGuestMustAttend: false,
      allowDoorAddons: false,
      attendeeNames: [],
    };
  }

  const names = sentNames ?? (current?.type === InvitationType.GROUP ? current.attendeeNames : []);
  const maxAttendees =
    input.maxAttendees ??
    (current?.type === InvitationType.GROUP ? current.maxAttendees : Math.max(2, names.length));
  if (!Number.isInteger(maxAttendees) || maxAttendees < 1) {
    throw new BadRequestException('The invitation must admit at least one person.');
  }
  if (names.length > maxAttendees) {
    throw new BadRequestException(
      `${names.length} names are listed but the invitation admits only ${maxAttendees}.`,
    );
  }
  return {
    type,
    maxAttendees,
    mainGuestMustAttend: input.mainGuestMustAttend ?? current?.mainGuestMustAttend ?? false,
    allowDoorAddons: input.allowDoorAddons ?? current?.allowDoorAddons ?? false,
    attendeeNames: names,
  };
}

/** Event ids from the client must all be events of this wedding (else 404). */
async function checkEvents(
  tx: Prisma.TransactionClient,
  weddingId: string,
  eventIds: string[] | undefined,
): Promise<string[]> {
  if (!eventIds?.length) return [];
  const found = await tx.weddingEvent.findMany({
    where: { id: { in: eventIds }, weddingId },
    select: { id: true },
  });
  if (found.length !== new Set(eventIds).size) throw new NotFoundException('Event not found');
  return found.map((e) => e.id);
}

/** Lowering the allowance below people already admitted or confirmed is refused. */
async function assertAllowanceCovers(
  tx: Prisma.TransactionClient,
  invitationId: string,
  maxAttendees: number,
) {
  const [admitted, rsvp] = await Promise.all([
    tx.checkInRecord.groupBy({
      by: ['eventId'],
      where: { invitationId, result: 'ADMITTED' },
      _count: { _all: true },
    }),
    tx.rSVPResponse.findUnique({ where: { invitationId }, select: { confirmedCount: true } }),
  ]);
  const most = Math.max(0, ...admitted.map((a) => a._count._all));
  if (most > maxAttendees) {
    throw new ConflictException(
      `${most} people have already checked in on this invitation; the allowance cannot be lower.`,
    );
  }
  if ((rsvp?.confirmedCount ?? 0) > maxAttendees) {
    throw new ConflictException(
      `The guest confirmed ${rsvp?.confirmedCount} people; the allowance cannot be lower.`,
    );
  }
}

function defaultDisplayName(g: {
  firstName: string;
  lastName: string | null;
  displayName: string | null;
}): string {
  return g.displayName || [g.firstName, g.lastName].filter(Boolean).join(' ');
}

/** The unique guestId index turns a concurrent second invite into a 409. */
function alreadyInvited(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    throw new ConflictException('This guest already has an invitation.');
  }
  throw err;
}
