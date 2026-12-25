import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { WeddingPermission } from '@wedlink/shared';
import { CheckinService } from './checkin.service';
import { AdmitDto, CheckinSearchDto, CheckinTargetDto } from './dto/checkin.dto';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { WeddingAccessGuard } from '../auth/wedding-access.guard';
import { RequireWeddingPermission } from '../auth/require-wedding-permission.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth.types';

/**
 * Entrance check-in (spec §8), scoped to one event of one wedding.
 * CHECKIN_SCAN: verify, admit, search, status. REPORTS_VIEW: report.
 * Scan results are 200 responses with an `outcome`; refusals are results,
 * not HTTP errors. 4xx means the request itself was wrong.
 */
@Controller('weddings/:weddingId/events/:eventId/checkin')
@UseGuards(SessionAuthGuard, WeddingAccessGuard)
export class CheckinController {
  constructor(private readonly checkin: CheckinService) {}

  /** Preview a scan without admitting anyone. */
  @Post('verify')
  @HttpCode(200)
  @RequireWeddingPermission(WeddingPermission.CHECKIN_SCAN)
  verify(
    @Param('weddingId') weddingId: string,
    @Param('eventId') eventId: string,
    @Body() dto: CheckinTargetDto,
  ) {
    return this.checkin.verify(weddingId, eventId, dto);
  }

  /** Admit people on one invitation (row-locked; see the service). */
  @Post('admit')
  @HttpCode(200)
  @RequireWeddingPermission(WeddingPermission.CHECKIN_SCAN)
  admit(
    @Param('weddingId') weddingId: string,
    @Param('eventId') eventId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: AdmitDto,
  ) {
    return this.checkin.admit(weddingId, eventId, user.id, dto);
  }

  @Get('search')
  @RequireWeddingPermission(WeddingPermission.CHECKIN_SCAN)
  manualSearch(
    @Param('weddingId') weddingId: string,
    @Param('eventId') eventId: string,
    @Query() query: CheckinSearchDto,
  ) {
    return this.checkin.manualSearch(weddingId, eventId, query.q);
  }

  @Get('status')
  @RequireWeddingPermission(WeddingPermission.CHECKIN_SCAN)
  status(@Param('weddingId') weddingId: string, @Param('eventId') eventId: string) {
    return this.checkin.status(weddingId, eventId);
  }

  @Get('report')
  @RequireWeddingPermission(WeddingPermission.REPORTS_VIEW)
  report(@Param('weddingId') weddingId: string, @Param('eventId') eventId: string) {
    return this.checkin.attendanceReport(weddingId, eventId);
  }
}
