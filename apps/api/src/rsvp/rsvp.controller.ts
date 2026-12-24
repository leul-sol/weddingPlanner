import { Body, Controller, Get, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { WeddingPermission } from '@wedlink/shared';
import { RsvpService } from './rsvp.service';
import { SubmitRsvpDto } from './dto/rsvp.dto';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { WeddingAccessGuard } from '../auth/wedding-access.guard';
import { RequireWeddingPermission } from '../auth/require-wedding-permission.decorator';

/** Authenticated RSVP views for organizers (spec §7, §10). */
@Controller('weddings/:weddingId/rsvp')
@UseGuards(SessionAuthGuard, WeddingAccessGuard)
export class RsvpController {
  constructor(private readonly rsvp: RsvpService) {}

  @Get('summary')
  @RequireWeddingPermission(WeddingPermission.RSVP_VIEW)
  summary(@Param('weddingId') weddingId: string) {
    return this.rsvp.summary(weddingId);
  }
}

/**
 * PUBLIC guest RSVP by invitation token (spec §7). Not wedding-guarded: the
 * token is the credential. Returns the updated invitation page data.
 */
@Controller('public/rsvp')
export class PublicRsvpController {
  constructor(private readonly rsvp: RsvpService) {}

  @Post(':token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  submit(@Param('token') token: string, @Body() dto: SubmitRsvpDto) {
    return this.rsvp.submitByToken(token, dto);
  }
}
