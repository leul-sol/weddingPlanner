import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  GUEST_FIELD_MAX,
  GUEST_IMPORT_FIELDS,
  GuestImportField,
  GuestLanguage,
} from '@wedlink/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.types';
import { ConfirmImportDto, PreviewImportDto } from './dto/guest.dto';
import {
  clean,
  DuplicateMatch,
  findExistingDuplicates,
  isValidEmail,
  isValidPhone,
  lockWeddingGuests,
  normalizeEmail,
  normalizePhone,
  parseLanguage,
} from './guest-fields';
import { detectKind, parseSheet } from './spreadsheet';

/**
 * Spreadsheet import (spec §6.3), in three stateless steps:
 *
 *  1. parse    – upload a .csv/.xlsx; returns headers, rows and a suggested
 *                column mapping. Nothing is written.
 *  2. preview  – the browser sends the mapped rows; every row is validated and
 *                checked for duplicates (phone/email) against this wedding's
 *                guests and earlier rows of the same file. Nothing is written.
 *  3. confirm  – the same rows plus the indexes the user excluded. The server
 *                repeats step 2 inside a transaction holding the wedding's
 *                guest lock, then creates only rows that are valid, not
 *                duplicates and not excluded. Everything else is counted in
 *                the returned summary, so nothing is dropped silently.
 *
 * The wedding always comes from the verified route; request bodies cannot
 * carry a weddingId (the validation pipe rejects unknown fields).
 */

export type RowStatus = 'valid' | 'invalid' | 'duplicate';

export interface ImportGuest {
  firstName: string | null;
  lastName: string | null;
  displayName: string | null;
  phone: string | null;
  email: string | null;
  category: string | null;
  language: GuestLanguage;
  notes: string | null;
}

export interface RowResult {
  index: number;
  line: number;
  status: RowStatus;
  /** The user left this row out; it is never created. */
  excluded: boolean;
  errors: string[];
  guest: ImportGuest;
  duplicateOf?:
    | { source: 'existing'; field: 'phone' | 'email'; guestId: string; name: string }
    | { source: 'file'; field: 'phone' | 'email'; line: number };
}

export interface Evaluation {
  rows: RowResult[];
  /** valid/invalid/duplicates count only rows that are not excluded. */
  summary: { total: number; valid: number; invalid: number; duplicates: number; excluded: number };
  /** Category names in valid, non-excluded rows that this wedding does not have yet. */
  newCategories: string[];
}

/** Header spellings recognized for each field (compared after squash()). */
const HEADER_SYNONYMS: Record<GuestImportField, string[]> = {
  firstName: ['firstname', 'first', 'givenname', 'forename', 'ስም'],
  lastName: ['lastname', 'last', 'surname', 'familyname', 'fathersname', 'fathername', 'የአባትስም'],
  fullName: ['name', 'fullname', 'guest', 'guestname', 'ሙሉስም'],
  displayName: ['displayname', 'nameoninvitation', 'invitationname', 'title'],
  phone: ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'cell', 'tel', 'telephone', 'whatsapp', 'ስልክ', 'ስልክቁጥር'],
  email: ['email', 'emailaddress', 'mail'],
  category: ['category', 'group', 'type', 'side', 'ምድብ'],
  language: ['language', 'lang', 'ቋንቋ'],
  notes: ['notes', 'note', 'comment', 'comments', 'remarks', 'ማስታወሻ'],
};

function squash(header: string): string {
  return header.toLowerCase().replace(/[\s_\-.'’()/]/g, '');
}

@Injectable()
export class GuestImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Step 1: read the uploaded file. */
  async parse(file: Express.Multer.File | undefined) {
    if (!file || !file.buffer?.length) {
      throw new BadRequestException('Choose a .csv or .xlsx file to upload.');
    }
    const kind = detectKind(file.originalname ?? '', file.buffer);
    const sheet = await parseSheet(kind, file.buffer);
    return {
      fileName: file.originalname,
      kind,
      headers: sheet.headers,
      rows: sheet.rows,
      lines: sheet.lines,
      suggestedMapping: suggestMapping(sheet.headers),
    };
  }

  /** Step 2: validate and find duplicates. Read-only. */
  preview(weddingId: string, dto: PreviewImportDto) {
    return evaluate(this.prisma, weddingId, dto);
  }

  /** Step 3: re-validate under the wedding's guest lock and create. */
  async confirm(weddingId: string, actor: AuthUser, dto: ConfirmImportDto) {
    const result = await this.prisma.$transaction(
      async (tx) => {
        await lockWeddingGuests(tx, weddingId);
        const ev = await evaluate(tx, weddingId, dto);
        const chosen = ev.rows.filter((r) => r.status === 'valid' && !r.excluded);

        // Create the categories the chosen rows need, then map names to ids.
        const toCreate = ev.newCategories;
        if (toCreate.length) {
          await tx.guestCategory.createMany({
            data: toCreate.map((name) => ({ weddingId, name })),
            skipDuplicates: true,
          });
        }
        const categories = await tx.guestCategory.findMany({
          where: { weddingId },
          select: { id: true, name: true },
        });
        const idByName = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));

        const { count } = await tx.guest.createMany({
          data: chosen.map((r) => ({
            weddingId,
            firstName: r.guest.firstName as string,
            lastName: r.guest.lastName,
            displayName: r.guest.displayName,
            phone: r.guest.phone,
            email: r.guest.email,
            categoryId: r.guest.category
              ? (idByName.get(r.guest.category.toLowerCase()) ?? null)
              : null,
            language: r.guest.language,
            notes: r.guest.notes,
          })),
        });

        return {
          created: count,
          excluded: ev.summary.excluded,
          invalid: ev.summary.invalid,
          duplicates: ev.summary.duplicates,
          total: ev.summary.total,
          categoriesCreated: toCreate,
          // Rows that were offered but not created, with the reason.
          skipped: ev.rows
            .filter((r) => r.status !== 'valid' && !r.excluded)
            .map((r) => ({ line: r.line, status: r.status, errors: r.errors })),
        };
      },
      { timeout: 30_000 },
    );

    await this.audit.record({
      actorUserId: actor.id,
      weddingId,
      action: 'GUESTS_IMPORTED',
      metadata: {
        fileName: dto.fileName ?? null,
        total: result.total,
        created: result.created,
        excluded: result.excluded,
        invalid: result.invalid,
        duplicates: result.duplicates,
        categoriesCreated: result.categoriesCreated,
      },
    });
    return result;
  }
}

/** One suggestion per column: a field, or null to ignore the column. */
export function suggestMapping(headers: string[]): (GuestImportField | null)[] {
  const taken = new Set<GuestImportField>();
  const out = headers.map((h) => {
    const key = squash(h);
    const field = GUEST_IMPORT_FIELDS.find(
      (f) => !taken.has(f) && HEADER_SYNONYMS[f].includes(key),
    );
    if (field) taken.add(field);
    return field ?? null;
  });
  // "Name" next to "Last name" means first name, not full name.
  if (taken.has('fullName') && taken.has('lastName') && !taken.has('firstName')) {
    const i = out.indexOf('fullName');
    out[i] = 'firstName';
  }
  return out;
}

async function evaluate(
  db: Prisma.TransactionClient,
  weddingId: string,
  dto: PreviewImportDto,
): Promise<Evaluation> {
  const { columns, rows } = dto;
  const col = (f: GuestImportField) => columns.indexOf(f);

  if (col('fullName') >= 0 && (col('firstName') >= 0 || col('lastName') >= 0)) {
    throw new BadRequestException(
      'Map either "Full name" or "First name"/"Last name", not both.',
    );
  }
  if (col('fullName') < 0 && col('firstName') < 0) {
    throw new BadRequestException('Map a column to "First name" or "Full name".');
  }
  if (dto.lines && dto.lines.length !== rows.length) {
    throw new BadRequestException('lines must have one entry per row.');
  }
  const exclude = new Set(dto.exclude ?? []);
  for (const i of exclude) {
    if (i < 0 || i >= rows.length) {
      throw new BadRequestException(`Excluded row ${i} does not exist.`);
    }
  }
  rows.forEach((r, i) => {
    if (r.length !== columns.length || r.some((c) => typeof c !== 'string' || c.length > 2000)) {
      throw new BadRequestException(`Row ${i} must hold one text value per mapped column.`);
    }
  });

  const [wedding, categories] = await Promise.all([
    db.wedding.findUniqueOrThrow({ where: { id: weddingId }, select: { defaultLanguage: true } }),
    db.guestCategory.findMany({ where: { weddingId }, select: { name: true } }),
  ]);
  const categoryByKey = new Map(categories.map((c) => [c.name.toLowerCase(), c.name]));
  const defaultLanguage = wedding.defaultLanguage as GuestLanguage;

  // Pass 1: normalize and validate each row on its own.
  const results: RowResult[] = rows.map((cells, index) => {
    const get = (f: GuestImportField) => (col(f) >= 0 ? clean(cells[col(f)]) : null);
    const errors: string[] = [];

    let firstName = get('firstName');
    let lastName = get('lastName');
    if (col('fullName') >= 0) {
      const parts = (get('fullName') ?? '').split(/\s+/).filter(Boolean);
      firstName = parts[0] ?? null;
      lastName = parts.slice(1).join(' ') || null;
    }
    const displayName = get('displayName');
    const notes = get('notes');

    if (!firstName) errors.push('First name is missing.');
    if (firstName && firstName.length > GUEST_FIELD_MAX.firstName) {
      errors.push(`First name is longer than ${GUEST_FIELD_MAX.firstName} characters.`);
    }
    if (lastName && lastName.length > GUEST_FIELD_MAX.lastName) {
      errors.push(`Last name is longer than ${GUEST_FIELD_MAX.lastName} characters.`);
    }
    if (displayName && displayName.length > GUEST_FIELD_MAX.displayName) {
      errors.push(`Display name is longer than ${GUEST_FIELD_MAX.displayName} characters.`);
    }
    if (notes && notes.length > GUEST_FIELD_MAX.notes) {
      errors.push(`Notes are longer than ${GUEST_FIELD_MAX.notes} characters.`);
    }

    const rawPhone = get('phone');
    const phone = normalizePhone(rawPhone);
    if (phone && !isValidPhone(phone)) errors.push(`Phone "${rawPhone}" is not a valid number.`);

    const email = normalizeEmail(get('email'));
    if (email && !isValidEmail(email)) errors.push(`Email "${email}" is not a valid address.`);

    let category: string | null = null;
    const rawCategory = get('category')?.replace(/\s+/g, ' ') ?? null;
    if (rawCategory) {
      if (rawCategory.length > GUEST_FIELD_MAX.categoryName) {
        errors.push(`Category is longer than ${GUEST_FIELD_MAX.categoryName} characters.`);
      } else {
        category = categoryByKey.get(rawCategory.toLowerCase()) ?? rawCategory;
      }
    }

    const rawLanguage = get('language');
    const parsedLanguage = rawLanguage ? parseLanguage(rawLanguage) : null;
    if (parsedLanguage === 'invalid') {
      errors.push(`Language "${rawLanguage}" is not recognized. Use EN or AM.`);
    }

    return {
      index,
      line: dto.lines?.[index] ?? index + 2,
      status: errors.length ? 'invalid' : 'valid',
      excluded: exclude.has(index),
      errors,
      guest: {
        firstName,
        lastName,
        displayName,
        phone,
        email,
        category,
        language:
          parsedLanguage && parsedLanguage !== 'invalid' ? parsedLanguage : defaultLanguage,
        notes,
      },
    };
  });

  // Pass 2: duplicates against this wedding's guests, then within the file.
  const valid = results.filter((r) => r.status === 'valid');
  const { byPhone, byEmail } = await findExistingDuplicates(
    db,
    weddingId,
    [...new Set(valid.map((r) => r.guest.phone).filter(Boolean) as string[])],
    [...new Set(valid.map((r) => r.guest.email).filter(Boolean) as string[])],
  );
  const seenPhone = new Map<string, number>();
  const seenEmail = new Map<string, number>();
  for (const r of valid) {
    const { phone, email } = r.guest;
    const existing: DuplicateMatch | undefined =
      (phone ? byPhone.get(phone) : undefined) ?? (email ? byEmail.get(email) : undefined);
    if (existing) {
      r.status = 'duplicate';
      r.duplicateOf = { source: 'existing', ...existing };
      r.errors.push(
        `${existing.name} is already on the guest list with this ${existing.field === 'phone' ? 'phone number' : 'email'}.`,
      );
      continue;
    }
    // An excluded row is not imported, so it cannot make a later row of the
    // file a duplicate, and is not checked against earlier rows either.
    if (r.excluded) continue;
    const field =
      phone !== null && seenPhone.has(phone)
        ? 'phone'
        : email !== null && seenEmail.has(email)
          ? 'email'
          : null;
    if (field) {
      const fileLine = (field === 'phone' ? seenPhone.get(phone!) : seenEmail.get(email!))!;
      r.status = 'duplicate';
      r.duplicateOf = { source: 'file', field, line: fileLine };
      r.errors.push(
        `Same ${field === 'phone' ? 'phone number' : 'email'} as line ${fileLine} of this file.`,
      );
      continue;
    }
    if (phone) seenPhone.set(phone, r.line);
    if (email) seenEmail.set(email, r.line);
  }

  const newCategories = [
    ...new Map(
      results
        .filter((r) => r.status === 'valid' && !r.excluded && r.guest.category)
        .map((r) => r.guest.category as string)
        .filter((name) => !categoryByKey.has(name.toLowerCase()))
        .map((name) => [name.toLowerCase(), name] as const),
    ).values(),
  ];

  const offered = results.filter((r) => !r.excluded);
  return {
    rows: results,
    summary: {
      total: results.length,
      valid: offered.filter((r) => r.status === 'valid').length,
      invalid: offered.filter((r) => r.status === 'invalid').length,
      duplicates: offered.filter((r) => r.status === 'duplicate').length,
      excluded: results.length - offered.length,
    },
    newCategories,
  };
}
