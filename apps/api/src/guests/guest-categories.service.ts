import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.types';

/**
 * Per-wedding guest categories. Names are unique within a wedding, compared
 * without regard to case ("family" and "Family" are the same category).
 */
@Injectable()
export class GuestCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(weddingId: string) {
    const rows = await this.prisma.guestCategory.findMany({
      where: { weddingId },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, _count: { select: { guests: true } } },
    });
    return rows.map((c) => ({ id: c.id, name: c.name, guestCount: c._count.guests }));
  }

  async create(weddingId: string, actor: AuthUser, rawName: string) {
    const name = normalizeCategoryName(rawName);
    const category = await this.prisma.$transaction(async (tx) => {
      await this.assertNameFree(tx, weddingId, name);
      return tx.guestCategory.create({ data: { weddingId, name } });
    }).catch(rethrowUniqueAsConflict);

    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'GUEST_CATEGORY_CREATED',
      target: category.id,
      metadata: { name },
    });
    return { id: category.id, name: category.name, guestCount: 0 };
  }

  async rename(weddingId: string, categoryId: string, actor: AuthUser, rawName: string) {
    const name = normalizeCategoryName(rawName);
    const before = await this.findOne(weddingId, categoryId);

    await this.prisma.$transaction(async (tx) => {
      await this.assertNameFree(tx, weddingId, name, categoryId);
      const { count } = await tx.guestCategory.updateMany({
        where: { id: categoryId, weddingId },
        data: { name },
      });
      if (count === 0) throw new NotFoundException('Category not found');
    }).catch(rethrowUniqueAsConflict);

    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'GUEST_CATEGORY_RENAMED',
      target: categoryId,
      metadata: { from: before.name, to: name },
    });
    const list = await this.list(weddingId);
    return list.find((c) => c.id === categoryId);
  }

  /** Deletes the category; its guests stay, without a category. */
  async remove(weddingId: string, categoryId: string, actor: AuthUser) {
    const category = await this.findOne(weddingId, categoryId);
    const cleared = await this.prisma.$transaction(async (tx) => {
      const { count: guests } = await tx.guest.updateMany({
        where: { weddingId, categoryId },
        data: { categoryId: null },
      });
      const { count } = await tx.guestCategory.deleteMany({
        where: { id: categoryId, weddingId },
      });
      if (count === 0) throw new NotFoundException('Category not found');
      return guests;
    });
    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'GUEST_CATEGORY_DELETED',
      target: categoryId,
      metadata: { name: category.name, guestsUncategorized: cleared },
    });
  }

  private async findOne(weddingId: string, categoryId: string) {
    const category = await this.prisma.guestCategory.findFirst({
      where: { id: categoryId, weddingId },
    });
    if (!category) throw new NotFoundException('Category not found');
    return category;
  }

  private async assertNameFree(
    tx: Prisma.TransactionClient,
    weddingId: string,
    name: string,
    exceptId?: string,
  ) {
    const clash = await tx.guestCategory.findFirst({
      where: {
        weddingId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
    });
    if (clash) {
      throw new ConflictException(`A category named "${clash.name}" already exists.`);
    }
  }
}

/** Trim and collapse inner whitespace; refuse a blank name. */
export function normalizeCategoryName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name === '') throw new BadRequestException('Category name is required.');
  return name;
}

function rethrowUniqueAsConflict(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    throw new ConflictException('A category with this name already exists.');
  }
  throw err;
}
