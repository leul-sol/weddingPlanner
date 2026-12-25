import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { CHECKIN_LIMITS, INVITATION_LIMITS } from '@wedlink/shared';

/**
 * Which invitation is at the door: either the scanned QR content (`code`:
 * the invitation URL or a bare token) or, from manual search, `invitationId`.
 * Exactly one is required (checked in the service).
 */
export class CheckinTargetDto {
  @IsOptional()
  @IsString()
  @MaxLength(CHECKIN_LIMITS.code)
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  invitationId?: string;
}

export class AdmitDto extends CheckinTargetDto {
  /** People entering now, named or not. Checked against what is left of the allowance. */
  @IsInt()
  @Min(1)
  @Max(INVITATION_LIMITS.maxAttendees)
  count!: number;

  /**
   * Names of people entering now (at most `count`). Names listed on the
   * invitation are matched to their seat; other names need allowDoorAddons.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(INVITATION_LIMITS.maxAttendees)
  @IsString({ each: true })
  @MaxLength(CHECKIN_LIMITS.doorName, { each: true })
  names?: string[];

  /** Staff confirm the main guest is here (required for the first entry when mainGuestMustAttend). */
  @IsOptional()
  @IsBoolean()
  mainGuestPresent?: boolean;

  /**
   * Chosen by the scanner app once per admit action. Sending it again (a
   * double tap or a retry after a dropped connection) returns the first
   * result instead of letting more people in.
   */
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9_-]+$/)
  requestId?: string;
}

export class CheckinSearchDto {
  @IsString()
  @MinLength(CHECKIN_LIMITS.searchMin)
  @MaxLength(100)
  q!: string;
}
