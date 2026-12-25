import { IsNotEmpty, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { TEMPLATE_LIMITS } from '@wedlink/shared';

export class CustomizeTemplateDto {
  /** Name of the copy; defaults to "<original> (custom)". */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEMPLATE_LIMITS.name)
  name?: string;
}

/** config is the whole design; it is checked with validateTemplateConfig(). */
export class UpdateTemplateDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEMPLATE_LIMITS.name)
  name?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}
