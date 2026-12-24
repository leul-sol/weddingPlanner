import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { INVITATION_LIMITS, RSVP_ANSWERS, RSVP_LIMITS, type RsvpAnswer } from '@wedlink/shared';

const NullableOptional = () => ValidateIf((_o, v) => v !== null && v !== undefined);

/**
 * A guest's answer. The count is checked against the invitation's allowance
 * in the service, inside a transaction; the cap here only rejects nonsense.
 */
export class SubmitRsvpDto {
  @IsIn(RSVP_ANSWERS)
  status!: RsvpAnswer;

  /** People coming, the guest included. Required (≥ 1) when CONFIRMED; 0 or omitted when DECLINED. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(INVITATION_LIMITS.maxAttendees)
  confirmedCount?: number;

  @NullableOptional()
  @IsString()
  @MaxLength(RSVP_LIMITS.dietaryNotes)
  dietaryNotes?: string | null;

  @NullableOptional()
  @IsString()
  @MaxLength(RSVP_LIMITS.accessibility)
  accessibility?: string | null;
}
