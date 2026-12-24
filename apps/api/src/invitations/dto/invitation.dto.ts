import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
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
  INVITATION_LIMITS,
  InvitationType,
  QR_PNG_SIZE,
  SHARE_CHANNELS,
  ShareChannel,
} from '@wedlink/shared';

/** Allows a field to be omitted or sent as null (to clear it). */
const NullableOptional = () => ValidateIf((_o, v) => v !== null && v !== undefined);

/**
 * Fields shared by create, update and bulk create. Allowance rules that
 * depend on several fields (type, maxAttendees, attendee names) are checked
 * in the service, where the stored values are known.
 */
class InvitationShapeDto {
  @IsOptional()
  @IsEnum(InvitationType)
  type?: InvitationType;

  /** Group only; individual invitations always admit exactly one person. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(INVITATION_LIMITS.maxAttendees)
  maxAttendees?: number;

  @IsOptional()
  @IsBoolean()
  mainGuestMustAttend?: boolean;

  @IsOptional()
  @IsBoolean()
  allowDoorAddons?: boolean;

  /** Events of this wedding the invitation admits to (besides open-to-all events). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(INVITATION_LIMITS.events)
  @ArrayUnique()
  @IsString({ each: true })
  eventIds?: string[];
}

export class CreateInvitationDto extends InvitationShapeDto {
  @IsString()
  @IsNotEmpty()
  guestId!: string;

  /** Defaults to the guest's display name or full name. */
  @IsOptional()
  @IsString()
  @MaxLength(INVITATION_LIMITS.displayName)
  displayName?: string;

  /** Group only: names of the people expected (at most maxAttendees). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(INVITATION_LIMITS.maxAttendees)
  @IsString({ each: true })
  @MaxLength(INVITATION_LIMITS.attendeeName, { each: true })
  attendeeNames?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(INVITATION_LIMITS.personalMessage)
  personalMessage?: string;
}

/** Every field optional. attendeeNames replaces the whole list when sent. */
export class UpdateInvitationDto extends InvitationShapeDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(INVITATION_LIMITS.displayName)
  displayName?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(INVITATION_LIMITS.maxAttendees)
  @IsString({ each: true })
  @MaxLength(INVITATION_LIMITS.attendeeName, { each: true })
  attendeeNames?: string[];

  @NullableOptional()
  @IsString()
  @MaxLength(INVITATION_LIMITS.personalMessage)
  personalMessage?: string | null;
}

/** One invitation per selected guest, all with the same settings. */
export class BulkCreateInvitationsDto extends InvitationShapeDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(INVITATION_LIMITS.bulkGuests)
  @ArrayUnique()
  @IsString({ each: true })
  guestIds!: string[];
}

export const INVITATION_LIST_STATUSES = ['NONE', 'DRAFT', 'PUBLISHED', 'REVOKED'] as const;
export type InvitationListStatus = (typeof INVITATION_LIST_STATUSES)[number];

export class ListInvitationsQueryDto {
  @IsOptional() @IsString() @MaxLength(100) search?: string;

  /** NONE = guests who have no invitation yet. */
  @IsOptional() @IsIn(INVITATION_LIST_STATUSES) status?: InvitationListStatus;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class ShareInvitationDto {
  @IsIn(SHARE_CHANNELS)
  channel!: ShareChannel;
}

export class QrQueryDto {
  /** PNG only: requested width/height in pixels. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(QR_PNG_SIZE.min)
  @Max(QR_PNG_SIZE.max)
  size?: number;

  /** "1" sends the image as a file download instead of inline. */
  @IsOptional()
  @IsIn(['0', '1'])
  download?: '0' | '1';
}
