import {
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class CreateEventDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  /** ISO 8601 date-time, e.g. 2027-01-15T16:00:00.000Z */
  @IsDateString()
  startsAt!: string;

  /** Optional. When present it must be after startsAt (checked in the service). */
  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  venueName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  venueAddress?: string;

  @IsOptional()
  @IsBoolean()
  openToAllGuests?: boolean;
}

/** Every field optional. Send null for endsAt/description/venue to clear it. */
export class UpdateEventDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsDateString()
  endsAt?: string | null;

  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(160)
  venueName?: string | null;

  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(300)
  venueAddress?: string | null;

  @IsOptional()
  @IsBoolean()
  openToAllGuests?: boolean;
}
