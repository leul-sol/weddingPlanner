import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { WeddingPermission } from '@wedlink/shared';
import { InvitationsService } from './invitations.service';
import {
  BulkCreateInvitationsDto,
  CreateInvitationDto,
  ListInvitationsQueryDto,
  QrQueryDto,
  ShareInvitationDto,
  UpdateInvitationDto,
} from './dto/invitation.dto';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { WeddingAccessGuard } from '../auth/wedding-access.guard';
import { RequireWeddingPermission } from '../auth/require-wedding-permission.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth.types';

/**
 * Invitations (spec §5.4, §8.1), nested under a wedding so WeddingAccessGuard
 * verifies membership and permission from :weddingId.
 * INVITES_MANAGE: list, create, edit, publish/unpublish, QR codes.
 * INVITES_REVOKE: revoke, regenerate the link. INVITES_SEND: record a share.
 */
@Controller('weddings/:weddingId/invitations')
@UseGuards(SessionAuthGuard, WeddingAccessGuard)
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  @RequireWeddingPermission(WeddingPermission.INVITES_MANAGE)
  list(@Param('weddingId') weddingId: string, @Query() query: ListInvitationsQueryDto) {
    return this.invitations.list(weddingId, query);
  }

  @Post()
  @RequireWeddingPermission(WeddingPermission.INVITES_MANAGE)
  create(
    @Param('weddingId') weddingId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateInvitationDto,
  ) {
    return this.invitations.create(weddingId, user, dto);
  }

  @Post('bulk')
  @RequireWeddingPermission(WeddingPermission.INVITES_MANAGE)
  bulkCreate(
    @Param('weddingId') weddingId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkCreateInvitationsDto,
  ) {
    return this.invitations.bulkCreate(weddingId, user, dto);
  }

  @Get(':invitationId')
  @RequireWeddingPermission(WeddingPermission.INVITES_MANAGE)
  findOne(@Param('weddingId') weddingId: string, @Param('invitationId') invitationId: string) {
    return this.invitations.findOne(weddingId, invitationId);
  }

  @Patch(':invitationId')
  @RequireWeddingPermission(WeddingPermission.INVITES_MANAGE)
  update(
    @Param('weddingId') weddingId: string,
    @Param('invitationId') invitationId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateInvitationDto,
  ) {
    return this.invitations.update(weddingId, invitationId, user, dto);
  }

  @Post(':invitationId/publish')
  @HttpCode(200)
  @RequireWeddingPermission(WeddingPermission.INVITES_MANAGE)
  publish(
    @Param('weddingId') weddingId: string,
    @Param('invitationId') invitationId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invitations.publish(weddingId, invitationId, user);
  }

  @Post(':invitationId/unpublish')
  @HttpCode(200)
  @RequireWeddingPermission(WeddingPermission.INVITES_MANAGE)
  unpublish(
    @Param('weddingId') weddingId: string,
    @Param('invitationId') invitationId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invitations.unpublish(weddingId, invitationId, user);
  }

  @Post(':invitationId/revoke')
  @HttpCode(200)
  @RequireWeddingPermission(WeddingPermission.INVITES_REVOKE)
  revoke(
    @Param('weddingId') weddingId: string,
    @Param('invitationId') invitationId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invitations.revoke(weddingId, invitationId, user);
  }

  @Post(':invitationId/regenerate-token')
  @HttpCode(200)
  @RequireWeddingPermission(WeddingPermission.INVITES_REVOKE)
  regenerateToken(
    @Param('weddingId') weddingId: string,
    @Param('invitationId') invitationId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invitations.regenerateToken(weddingId, invitationId, user);
  }

  /** Records that the link was shared. Nothing is sent and nothing is marked delivered. */
  @Post(':invitationId/share')
  @HttpCode(200)
  @RequireWeddingPermission(WeddingPermission.INVITES_SEND)
  share(
    @Param('weddingId') weddingId: string,
    @Param('invitationId') invitationId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: ShareInvitationDto,
  ) {
    return this.invitations.share(weddingId, invitationId, user, dto.channel);
  }

  @Get(':invitationId/qr.png')
  @RequireWeddingPermission(WeddingPermission.INVITES_MANAGE)
  async qrPng(
    @Param('weddingId') weddingId: string,
    @Param('invitationId') invitationId: string,
    @Query() query: QrQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.invitations.qrCode(weddingId, invitationId, 'png', query.size);
    return sendImage(res, file, query.download === '1');
  }

  @Get(':invitationId/qr.svg')
  @RequireWeddingPermission(WeddingPermission.INVITES_MANAGE)
  async qrSvg(
    @Param('weddingId') weddingId: string,
    @Param('invitationId') invitationId: string,
    @Query() query: QrQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.invitations.qrCode(weddingId, invitationId, 'svg');
    return sendImage(res, file, query.download === '1');
  }
}

/**
 * The image contains a bearer link, so it is never cached. The CSP keeps a
 * directly opened SVG from running anything.
 */
function sendImage(
  res: Response,
  file: { body: Buffer; contentType: string; fileName: string },
  download: boolean,
) {
  res.set({
    'Content-Type': file.contentType,
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${file.fileName}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
  });
  return new StreamableFile(file.body);
}

/**
 * PUBLIC invitation page (spec §5.5, slice 4). Not wedding-guarded — resolved
 * by the opaque token only. Kept as a separate controller so it is obviously
 * outside the authenticated, wedding-scoped surface.
 */
@Controller('public/invitations')
export class PublicInvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  /** Personal data behind a bearer link: never cached by browsers or proxies. */
  @Get(':token')
  @Header('Cache-Control', 'no-store')
  getByToken(@Param('token') token: string) {
    return this.invitations.getByPublicToken(token);
  }

  /** The guest's own entry QR code (same rules as the page). */
  @Get(':token/qr.png')
  async qrPng(
    @Param('token') token: string,
    @Query() query: QrQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.invitations.publicQrCode(token, 'png', query.size);
    return sendImage(res, file, query.download === '1');
  }

  @Get(':token/qr.svg')
  async qrSvg(
    @Param('token') token: string,
    @Query() query: QrQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.invitations.publicQrCode(token, 'svg');
    return sendImage(res, file, query.download === '1');
  }
}
