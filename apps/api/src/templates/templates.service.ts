import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  BUILT_IN_TEMPLATES,
  DEFAULT_TEMPLATE_KEY,
  TEMPLATE_LIMITS,
  normalizeTemplateConfig,
  validateTemplateConfig,
} from '@wedlink/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.types';
import { CustomizeTemplateDto, UpdateTemplateDto } from './dto/template.dto';

const templateSelect = {
  id: true,
  key: true,
  name: true,
  isGlobal: true,
  config: true,
  updatedAt: true,
} satisfies Prisma.InvitationTemplateSelect;

type TemplateRow = Prisma.InvitationTemplateGetPayload<{ select: typeof templateSelect }>;

/**
 * Invitation templates (spec §5.1, §5.2).
 *
 * The global library is defined in code (BUILT_IN_TEMPLATES) and written to
 * the database by key when the API starts. Globals are read-only through the
 * API. A wedding customizes by copying a template into its own row
 * (isGlobal false, weddingId set); edits touch only that row, so a global
 * template or another wedding's copy can never change. Every wedding-scoped
 * lookup filters by the weddingId WeddingAccessGuard verified, so another
 * wedding's copy is "not found".
 */
@Injectable()
export class TemplatesService implements OnModuleInit {
  private readonly log = new Logger(TemplatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit() {
    for (const t of BUILT_IN_TEMPLATES) {
      const data = { name: t.name, isGlobal: true, weddingId: null, config: t.config as object };
      try {
        await this.prisma.invitationTemplate.upsert({
          where: { key: t.key },
          create: { key: t.key, ...data },
          update: data,
        });
      } catch (err) {
        // Another instance starting at the same time created it first.
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      }
    }
    this.log.log(`Built-in invitation templates ready (${BUILT_IN_TEMPLATES.length})`);
  }

  /** The global library, in the order defined in code. */
  async list() {
    const rows = await this.prisma.invitationTemplate.findMany({
      where: { isGlobal: true, key: { in: BUILT_IN_TEMPLATES.map((t) => t.key) } },
      select: templateSelect,
    });
    const order = BUILT_IN_TEMPLATES.map((t) => t.key);
    return rows
      .sort((a, b) => order.indexOf(a.key!) - order.indexOf(b.key!))
      .map((r) => view(r));
  }

  /** Library + this wedding's copies + which one guests see. */
  async forWedding(weddingId: string) {
    const [library, custom, wedding] = await Promise.all([
      this.list(),
      this.prisma.invitationTemplate.findMany({
        where: { weddingId, isGlobal: false },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: templateSelect,
      }),
      this.prisma.wedding.findUniqueOrThrow({
        where: { id: weddingId },
        select: { invitationTemplateId: true, theme: true },
      }),
    ]);
    const fallback =
      library.find((t) => t.key === wedding.theme) ??
      library.find((t) => t.key === DEFAULT_TEMPLATE_KEY);
    return {
      library,
      custom: custom.map((r) => view(r)),
      activeTemplateId: wedding.invitationTemplateId ?? fallback?.id ?? null,
    };
  }

  /** Copy a global template (or one of this wedding's copies) for this wedding. */
  async customizeForWedding(
    weddingId: string,
    templateId: string,
    actor: AuthUser,
    dto: CustomizeTemplateDto,
  ) {
    const source = await this.usable(weddingId, templateId);
    const copy = await this.prisma.$transaction(async (tx) => {
      // Serialize copies per wedding so the limit holds under parallel requests.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7208, hashtext(${weddingId}))`;
      const count = await tx.invitationTemplate.count({ where: { weddingId, isGlobal: false } });
      if (count >= TEMPLATE_LIMITS.perWedding) {
        throw new ConflictException(
          `A wedding can keep up to ${TEMPLATE_LIMITS.perWedding} custom designs. Delete one first.`,
        );
      }
      return tx.invitationTemplate.create({
        data: {
          name: dto.name?.trim() || `${source.name} (custom)`.slice(0, TEMPLATE_LIMITS.name),
          isGlobal: false,
          weddingId,
          config: normalizeTemplateConfig(source.config, source.key) as object,
        },
        select: templateSelect,
      });
    });
    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'TEMPLATE_CUSTOMIZED',
      target: copy.id,
      metadata: { from: source.id },
    });
    return view(copy);
  }

  /** Edit one of this wedding's copies. Globals and other weddings' copies are not found. */
  async update(weddingId: string, templateId: string, actor: AuthUser, dto: UpdateTemplateDto) {
    const data: Prisma.InvitationTemplateUpdateManyMutationInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.config !== undefined) {
      const r = validateTemplateConfig(dto.config);
      if (!r.ok) throw new BadRequestException(r.errors);
      data.config = r.config as object;
    }
    const { count } = await this.prisma.invitationTemplate.updateMany({
      where: { id: templateId, weddingId, isGlobal: false },
      data,
    });
    if (count === 0) throw new NotFoundException('Design not found. Customize a template to edit it.');
    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'TEMPLATE_UPDATED',
      target: templateId,
      metadata: { fields: Object.keys(data) },
    });
    return view(await this.own(weddingId, templateId));
  }

  /** Delete a copy. If guests were seeing it, the wedding falls back to its default design. */
  async remove(weddingId: string, templateId: string, actor: AuthUser) {
    const { count } = await this.prisma.invitationTemplate.deleteMany({
      where: { id: templateId, weddingId, isGlobal: false },
    });
    if (count === 0) throw new NotFoundException('Design not found');
    await this.audit.record({ actorUserId: actor.id, weddingId, action: 'TEMPLATE_DELETED', target: templateId });
  }

  /** Make a global template or one of this wedding's copies the design guests see. */
  async use(weddingId: string, templateId: string, actor: AuthUser) {
    await this.usable(weddingId, templateId);
    await this.prisma.wedding.update({
      where: { id: weddingId },
      data: { invitationTemplateId: templateId },
    });
    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'WEDDING_TEMPLATE_SELECTED',
      target: templateId,
    });
    return this.forWedding(weddingId);
  }

  // ── helpers ──

  /** A global template or a copy belonging to this wedding; anything else is 404. */
  private async usable(weddingId: string, templateId: string): Promise<TemplateRow> {
    const t = await this.prisma.invitationTemplate.findFirst({
      where: { id: templateId, OR: [{ isGlobal: true, weddingId: null }, { weddingId, isGlobal: false }] },
      select: templateSelect,
    });
    if (!t) throw new NotFoundException('Template not found');
    return t;
  }

  private async own(weddingId: string, templateId: string): Promise<TemplateRow> {
    const t = await this.prisma.invitationTemplate.findFirst({
      where: { id: templateId, weddingId, isGlobal: false },
      select: templateSelect,
    });
    if (!t) throw new NotFoundException('Design not found');
    return t;
  }
}

function view(t: TemplateRow) {
  return {
    id: t.id,
    key: t.key,
    name: t.name,
    isGlobal: t.isGlobal,
    config: normalizeTemplateConfig(t.config, t.key),
    updatedAt: t.updatedAt,
  };
}
