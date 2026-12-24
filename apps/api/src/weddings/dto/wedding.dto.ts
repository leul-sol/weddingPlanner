import {
  IsString,
  IsOptional,
  IsNotEmpty,
  IsDateString,
  IsEnum,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { WeddingStatus, AlbumPrivacy, GuestLanguage } from '@wedlink/shared';
import { IsTimeZone } from '../../common/is-time-zone.validator';

export class CreateWeddingDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string;

  @IsString()
  @IsNotEmpty()
  groomName!: string;

  @IsString()
  @IsNotEmpty()
  brideName!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsDateString()
  date!: string;

  @IsOptional()
  @IsString()
  startTime?: string;

  @IsOptional()
  @IsString()
  endTime?: string;

  /** IANA zone for every event time and the RSVP deadline. */
  @IsOptional()
  @IsTimeZone()
  timeZone?: string;

  @IsOptional()
  @IsString()
  venueName?: string;

  @IsOptional()
  @IsString()
  venueAddress?: string;

  @IsOptional()
  @IsString()
  mapUrl?: string;

  @IsOptional()
  @IsString()
  contactInfo?: string;

  @IsOptional()
  @IsString()
  theme?: string;

  @IsOptional()
  @IsEnum(GuestLanguage)
  defaultLanguage?: GuestLanguage;

  @IsOptional()
  @IsEnum(AlbumPrivacy)
  albumPrivacy?: AlbumPrivacy;

  /** Last moment guests can answer. Without "Z" or an offset it is read in timeZone. */
  @IsOptional()
  @IsDateString()
  rsvpDeadline?: string;
}

export class UpdateWeddingDto {
  @IsOptional() @IsString() @MaxLength(160) title?: string;
  @IsOptional() @IsString() groomName?: string;
  @IsOptional() @IsString() brideName?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() startTime?: string;
  @IsOptional() @IsString() endTime?: string;
  @IsOptional() @IsTimeZone() timeZone?: string;
  @IsOptional() @IsString() venueName?: string;
  @IsOptional() @IsString() venueAddress?: string;
  @IsOptional() @IsString() mapUrl?: string;
  @IsOptional() @IsString() contactInfo?: string;
  @IsOptional() @IsString() theme?: string;
  @IsOptional() @IsEnum(GuestLanguage) defaultLanguage?: GuestLanguage;
  @IsOptional() @IsEnum(AlbumPrivacy) albumPrivacy?: AlbumPrivacy;
  /** Send null to remove the deadline. */
  @ValidateIf((_o, v) => v !== null && v !== undefined) @IsDateString() rsvpDeadline?: string | null;
}

export class ChangeStatusDto {
  @IsEnum(WeddingStatus)
  status!: WeddingStatus;
}
