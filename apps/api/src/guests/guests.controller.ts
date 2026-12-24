import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { GUEST_IMPORT_LIMITS, WeddingPermission } from '@wedlink/shared';
import { GuestsService } from './guests.service';
import { GuestImportService } from './guest-import.service';
import {
  ConfirmImportDto,
  CreateGuestDto,
  ExportGuestsQueryDto,
  ListGuestsQueryDto,
  PreviewImportDto,
  UpdateGuestDto,
} from './dto/guest.dto';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { WeddingAccessGuard } from '../auth/wedding-access.guard';
import { RequireWeddingPermission } from '../auth/require-wedding-permission.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth.types';

/**
 * Guests (spec §6), nested under a wedding so WeddingAccessGuard can verify
 * the caller's membership and permission from :weddingId.
 * Reading needs GUESTS_VIEW, changes GUESTS_MANAGE, imports GUESTS_IMPORT.
 */
@Controller('weddings/:weddingId/guests')
@UseGuards(SessionAuthGuard, WeddingAccessGuard)
export class GuestsController {
  constructor(
    private readonly guests: GuestsService,
    private readonly importer: GuestImportService,
  ) {}

  @Get()
  @RequireWeddingPermission(WeddingPermission.GUESTS_VIEW)
  list(@Param('weddingId') weddingId: string, @Query() query: ListGuestsQueryDto) {
    return this.guests.list(weddingId, query);
  }

  // Declared before ':guestId' so "export" is not taken for an id.
  @Get('export')
  @RequireWeddingPermission(WeddingPermission.GUESTS_VIEW)
  async exportGuests(
    @Param('weddingId') weddingId: string,
    @CurrentUser() user: AuthUser,
    @Query() query: ExportGuestsQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.guests.exportGuests(weddingId, user, query.format ?? 'csv');
    res.set({
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file.body);
  }

  @Get(':guestId')
  @RequireWeddingPermission(WeddingPermission.GUESTS_VIEW)
  findOne(@Param('weddingId') weddingId: string, @Param('guestId') guestId: string) {
    return this.guests.findOne(weddingId, guestId);
  }

  @Post()
  @RequireWeddingPermission(WeddingPermission.GUESTS_MANAGE)
  create(
    @Param('weddingId') weddingId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateGuestDto,
  ) {
    return this.guests.create(weddingId, user, dto);
  }

  @Patch(':guestId')
  @RequireWeddingPermission(WeddingPermission.GUESTS_MANAGE)
  update(
    @Param('weddingId') weddingId: string,
    @Param('guestId') guestId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateGuestDto,
  ) {
    return this.guests.update(weddingId, guestId, user, dto);
  }

  @Delete(':guestId')
  @HttpCode(204)
  @RequireWeddingPermission(WeddingPermission.GUESTS_MANAGE)
  remove(
    @Param('weddingId') weddingId: string,
    @Param('guestId') guestId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.guests.remove(weddingId, guestId, user);
  }

  // ── Import (spec §6.3): parse -> preview -> confirm ──

  /** Multipart upload, field "file". Over the size limit -> 413. */
  @Post('import/parse')
  @HttpCode(200)
  @RequireWeddingPermission(WeddingPermission.GUESTS_IMPORT)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: GUEST_IMPORT_LIMITS.maxFileBytes, files: 1, fields: 0 },
    }),
  )
  parseImport(@UploadedFile() file: Express.Multer.File | undefined) {
    return this.importer.parse(file);
  }

  @Post('import/preview')
  @HttpCode(200)
  @RequireWeddingPermission(WeddingPermission.GUESTS_IMPORT)
  previewImport(@Param('weddingId') weddingId: string, @Body() dto: PreviewImportDto) {
    return this.importer.preview(weddingId, dto);
  }

  @Post('import')
  @HttpCode(200)
  @RequireWeddingPermission(WeddingPermission.GUESTS_IMPORT)
  confirmImport(
    @Param('weddingId') weddingId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: ConfirmImportDto,
  ) {
    return this.importer.confirm(weddingId, user, dto);
  }
}
