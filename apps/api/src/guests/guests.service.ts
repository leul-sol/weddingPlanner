import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GuestLanguage } from '@wedlink/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.types';
import {
  CreateGuestDto,
  ListGuestsQueryDto,
  UpdateGuestDto,
} from './dto/guest.dto';
import {
  clean,
  findExistingDuplicates,
  isValidEmail,
  isValidPhone,
  lockWeddingGuests,
  normalizeEmail,
  normalizePhone,
} from './guest-fields';
import { writeCsv, writeXlsx } from './spreadsheet';

/** Fields returned for a guest everywhere in the API. */
export const guestSelect = {
  id: true,
  weddingId: true,
  firstName: true,
  lastName: true,
  displayName: true,
  phone: true,
  email: true,
  language: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
  category: { select: { id: true, name: true } },
} satisfies Prisma.GuestSelect;

/** Export columns. The import recognizes these headers, so files round-trip. */
const EXPORT_HEADERS = [
  'First name',
  'Last name',
  'Display name',
  'Phone',
  'Email',
  'Category',
  'Language',
  'Notes',
  'Added on',
];

/**
 * Guest management (spec §6). Every query is scoped by the weddingId that
 * WeddingAccessGuard verified. A guestId from the URL is only ever looked up
 * together with that weddingId, so another wedding's guest is "not found",
 * and writes use updateMany/deleteMany with weddingId in the filter.
 */
@Injectable()
export class GuestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(weddingId: string, q: ListGuestsQueryDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const order = q.order ?? (q.sort === 'createdAt' ? 'desc' : 'asc');

    const where: Prisma.GuestWhereInput = { weddingId };
    if (q.categoryId === 'none') where.categoryId = null;
    else if (q.categoryId) where.categoryId = q.categoryId;

    // Every word must match some field, so "selam tes" finds Selam Tesfaye.
    const words = (q.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5);
    if (words.length) {
      where.AND = words.map((w) => {
        const or: Prisma.GuestWhereInput[] = [
          { firstName: { contains: w, mode: 'insensitive' } },
          { lastName: { contains: w, mode: 'insensitive' } },
          { displayName: { contains: w, mode: 'insensitive' } },
          { email: { contains: w.toLowerCase() } },
        ];
        const phone = normalizePhone(w);
        if (phone && /\d/.test(phone)) or.push({ phone: { contains: phone } });
        return { OR: or };
      });
    }

    const orderBy: Prisma.GuestOrderByWithRelationInput[] =
      q.sort === 'createdAt'
        ? [{ createdAt: order }]
        : q.sort === 'category'
          ? [{ category: { name: order } }, { firstName: 'asc' }, { lastName: 'asc' }]
          : [{ firstName: order }, { lastName: order }];
    orderBy.push({ id: 'asc' }); // stable pages

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.guest.count({ where }),
      this.prisma.guest.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          ...guestSelect,
          // Invitation and RSVP status for the guest list (spec §6.1). No token.
          invitation: {
            select: {
              id: true,
              status: true,
              type: true,
              maxAttendees: true,
              rsvp: { select: { status: true, confirmedCount: true } },
            },
          },
        },
      }),
    ]);
    return {
      data: rows,
      pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) },
    };
  }

  async findOne(weddingId: string, guestId: string) {
    const guest = await this.prisma.guest.findFirst({
      where: { id: guestId, weddingId },
      select: guestSelect,
    });
    if (!guest) throw new NotFoundException('Guest not found');
    return guest;
  }

  async create(weddingId: string, actor: AuthUser, dto: CreateGuestDto) {
    const phone = checkedPhone(dto.phone);
    const email = checkedEmail(dto.email);

    const guest = await this.prisma.$transaction(async (tx) => {
      await lockWeddingGuests(tx, weddingId);
      const categoryId = await resolveCategory(tx, weddingId, dto.categoryId);
      await assertNoDuplicate(tx, weddingId, phone, email);
      const language =
        dto.language ??
        ((
          await tx.wedding.findUniqueOrThrow({
            where: { id: weddingId },
            select: { defaultLanguage: true },
          })
        ).defaultLanguage as GuestLanguage);
      return tx.guest.create({
        data: {
          weddingId,
          firstName: dto.firstName.trim(),
          lastName: clean(dto.lastName),
          displayName: clean(dto.displayName),
          phone,
          email,
          categoryId,
          language,
          notes: clean(dto.notes),
        },
        select: guestSelect,
      });
    });

    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'GUEST_CREATED',
      target: guest.id,
    });
    return guest;
  }

  async update(
    weddingId: string,
    guestId: string,
    actor: AuthUser,
    dto: UpdateGuestDto,
  ) {
    const data: Prisma.GuestUncheckedUpdateManyInput = {};
    if (dto.firstName !== undefined) {
      const first = dto.firstName.trim();
      if (!first) throw new BadRequestException('First name is required.');
      data.firstName = first;
    }
    if (dto.lastName !== undefined) data.lastName = clean(dto.lastName);
    if (dto.displayName !== undefined) data.displayName = clean(dto.displayName);
    if (dto.notes !== undefined) data.notes = clean(dto.notes);
    if (dto.language !== undefined) data.language = dto.language;
    if (dto.phone !== undefined) data.phone = checkedPhone(dto.phone);
    if (dto.email !== undefined) data.email = checkedEmail(dto.email);

    await this.prisma.$transaction(async (tx) => {
      await lockWeddingGuests(tx, weddingId);
      const existing = await tx.guest.findFirst({
        where: { id: guestId, weddingId },
        select: { phone: true, email: true },
      });
      if (!existing) throw new NotFoundException('Guest not found');

      if (dto.categoryId !== undefined) {
        data.categoryId = await resolveCategory(tx, weddingId, dto.categoryId);
      }
      // Only a changed phone/email is checked, so an old record that already
      // shares a number can still be edited.
      const phone = data.phone as string | null | undefined;
      const email = data.email as string | null | undefined;
      await assertNoDuplicate(
        tx,
        weddingId,
        phone !== undefined && phone !== existing.phone ? phone : null,
        email !== undefined && email !== existing.email ? email : null,
        guestId,
      );

      await tx.guest.updateMany({ where: { id: guestId, weddingId }, data });
    });

    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'GUEST_UPDATED',
      target: guestId,
      metadata: { fields: Object.keys(data) },
    });
    return this.findOne(weddingId, guestId);
  }

  /**
   * Delete a guest; their invitation goes with them (cascade). Refused once
   * the invitation has check-in records, because those are the append-only
   * attendance trail and would otherwise be cascade-deleted.
   */
  async remove(weddingId: string, guestId: string, actor: AuthUser) {
    const guest = await this.findOne(weddingId, guestId);

    await this.prisma.$transaction(async (tx) => {
      const checkIns = await tx.checkInRecord.count({
        where: { weddingId, invitation: { guestId } },
      });
      if (checkIns > 0) {
        throw new ConflictException(
          'This guest has already been checked in and cannot be deleted.',
        );
      }
      const { count } = await tx.guest.deleteMany({ where: { id: guestId, weddingId } });
      if (count === 0) throw new NotFoundException('Guest not found');
    });

    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'GUEST_DELETED',
      target: guestId,
      metadata: { name: [guest.firstName, guest.lastName].filter(Boolean).join(' ') },
    });
  }

  /** The whole guest list of this wedding as CSV or Excel. */
  async exportGuests(weddingId: string, actor: AuthUser, format: 'csv' | 'xlsx') {
    const [wedding, guests] = await Promise.all([
      this.prisma.wedding.findUniqueOrThrow({
        where: { id: weddingId },
        select: { groomName: true, brideName: true },
      }),
      this.prisma.guest.findMany({
        where: { weddingId },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
        select: guestSelect,
      }),
    ]);

    const rows = guests.map((g) => [
      g.firstName,
      g.lastName ?? '',
      g.displayName ?? '',
      g.phone ?? '',
      g.email ?? '',
      g.category?.name ?? '',
      g.language,
      g.notes ?? '',
      g.createdAt.toISOString().slice(0, 10),
    ]);

    const stamp = new Date().toISOString().slice(0, 10);
    const slug =
      `${wedding.groomName}-${wedding.brideName}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'wedding';
    const fileName = `guests-${slug}-${stamp}.${format}`;

    const body =
      format === 'csv'
        ? writeCsv(EXPORT_HEADERS, rows)
        : await writeXlsx('Guests', EXPORT_HEADERS, rows);

    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'GUESTS_EXPORTED',
      metadata: { format, count: guests.length },
    });

    return {
      body,
      fileName,
      contentType:
        format === 'csv'
          ? 'text/csv; charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }
}

function checkedPhone(raw: string | null | undefined): string | null {
  const phone = normalizePhone(raw);
  if (phone && !isValidPhone(phone)) {
    throw new BadRequestException(
      'Phone must be 7 to 15 digits, optionally starting with +.',
    );
  }
  return phone;
}

function checkedEmail(raw: string | null | undefined): string | null {
  const email = normalizeEmail(raw);
  if (email && !isValidEmail(email)) {
    throw new BadRequestException('Email is not a valid address.');
  }
  return email;
}

/** A categoryId from the client must belong to this wedding. */
async function resolveCategory(
  tx: Prisma.TransactionClient,
  weddingId: string,
  categoryId: string | null | undefined,
): Promise<string | null> {
  if (!categoryId) return null;
  const found = await tx.guestCategory.findFirst({
    where: { id: categoryId, weddingId },
    select: { id: true },
  });
  if (!found) throw new BadRequestException('Unknown category for this wedding.');
  return found.id;
}

async function assertNoDuplicate(
  tx: Prisma.TransactionClient,
  weddingId: string,
  phone: string | null,
  email: string | null,
  exceptGuestId?: string,
) {
  const { byPhone, byEmail } = await findExistingDuplicates(
    tx,
    weddingId,
    phone ? [phone] : [],
    email ? [email] : [],
    exceptGuestId,
  );
  const match = (phone && byPhone.get(phone)) || (email && byEmail.get(email));
  if (match) {
    throw new ConflictException(
      `${match.name} already has this ${match.field === 'phone' ? 'phone number' : 'email'}.`,
    );
  }
}
