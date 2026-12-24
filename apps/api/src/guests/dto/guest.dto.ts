import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  GUEST_FIELD_MAX,
  GUEST_IMPORT_FIELDS,
  GUEST_IMPORT_LIMITS,
  GuestImportField,
  GuestLanguage,
} from '@wedlink/shared';

/** Allows a field to be omitted or sent as null (to clear it). */
const NullableOptional = () => ValidateIf((_o, v) => v !== null && v !== undefined);

/**
 * Phone and email are checked in the service after normalization, with the
 * same rules the import uses, so the two paths can never disagree.
 */
export class CreateGuestDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(GUEST_FIELD_MAX.firstName)
  firstName!: string;

  @IsOptional() @IsString() @MaxLength(GUEST_FIELD_MAX.lastName) lastName?: string;
  @IsOptional() @IsString() @MaxLength(GUEST_FIELD_MAX.displayName) displayName?: string;
  @IsOptional() @IsString() @MaxLength(GUEST_FIELD_MAX.phone) phone?: string;
  @IsOptional() @IsString() @MaxLength(GUEST_FIELD_MAX.email) email?: string;
  /** Must be a category of this wedding. */
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsEnum(GuestLanguage) language?: GuestLanguage;
  @IsOptional() @IsString() @MaxLength(GUEST_FIELD_MAX.notes) notes?: string;
}

/** Allows a field to be omitted, but not sent as null (it cannot be cleared). */
const OmittableNotNull = () => ValidateIf((_o, v) => v !== undefined);

/** Every field optional. Send null (or "") for optional fields to clear them. */
export class UpdateGuestDto {
  @OmittableNotNull()
  @IsString()
  @IsNotEmpty()
  @MaxLength(GUEST_FIELD_MAX.firstName)
  firstName?: string;

  @NullableOptional() @IsString() @MaxLength(GUEST_FIELD_MAX.lastName) lastName?: string | null;
  @NullableOptional() @IsString() @MaxLength(GUEST_FIELD_MAX.displayName) displayName?: string | null;
  @NullableOptional() @IsString() @MaxLength(GUEST_FIELD_MAX.phone) phone?: string | null;
  @NullableOptional() @IsString() @MaxLength(GUEST_FIELD_MAX.email) email?: string | null;
  @NullableOptional() @IsString() categoryId?: string | null;
  @OmittableNotNull() @IsEnum(GuestLanguage) language?: GuestLanguage;
  @NullableOptional() @IsString() @MaxLength(GUEST_FIELD_MAX.notes) notes?: string | null;
}

export const GUEST_SORTS = ['name', 'createdAt', 'category'] as const;
export type GuestSort = (typeof GUEST_SORTS)[number];

export class ListGuestsQueryDto {
  @IsOptional() @IsString() @MaxLength(100) search?: string;

  /** A category id of this wedding, or "none" for guests without a category. */
  @IsOptional() @IsString() categoryId?: string;

  @IsOptional() @IsIn(GUEST_SORTS) sort?: GuestSort;
  @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class ExportGuestsQueryDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class GuestCategoryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(GUEST_FIELD_MAX.categoryName)
  name!: string;
}

/**
 * Import preview (spec §6.3). The browser has already applied the column
 * mapping: `columns[j]` names the guest field held in `rows[i][j]`.
 * The server validates every cell itself; nothing here is trusted.
 */
export class PreviewImportDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(GUEST_IMPORT_FIELDS, { each: true })
  columns!: GuestImportField[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(GUEST_IMPORT_LIMITS.maxRows)
  @IsArray({ each: true })
  rows!: string[][];

  /** Spreadsheet line number of each row, for messages. Defaults to index + 2. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(GUEST_IMPORT_LIMITS.maxRows)
  @IsInt({ each: true })
  lines?: number[];

  /**
   * Row indexes (into `rows`) the user chose to leave out. Excluded rows are
   * not created and do not count as the "first" row when duplicates within
   * the file are detected, so preview and confirm agree.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(GUEST_IMPORT_LIMITS.maxRows)
  @IsInt({ each: true })
  exclude?: number[];
}

export class ConfirmImportDto extends PreviewImportDto {
  /** Original file name, recorded in the audit log only. */
  @IsOptional() @IsString() @MaxLength(255) fileName?: string;
}
