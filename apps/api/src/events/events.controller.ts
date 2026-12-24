import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { WeddingPermission } from '@wedlink/shared';
import { EventsService } from './events.service';
import { CreateEventDto, UpdateEventDto } from './dto/event.dto';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { WeddingAccessGuard } from '../auth/wedding-access.guard';
import { RequireWeddingPermission } from '../auth/require-wedding-permission.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth.types';

/**
 * Wedding events (spec §4.2). Any member of the wedding may read events
 * (entrance staff need them to pick where they scan); changes require
 * EVENTS_MANAGE.
 */
@Controller('weddings/:weddingId/events')
@UseGuards(SessionAuthGuard, WeddingAccessGuard)
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  list(@Param('weddingId') weddingId: string) {
    return this.events.list(weddingId);
  }

  @Get(':eventId')
  findOne(
    @Param('weddingId') weddingId: string,
    @Param('eventId') eventId: string,
  ) {
    return this.events.findOne(weddingId, eventId);
  }

  @Post()
  @RequireWeddingPermission(WeddingPermission.EVENTS_MANAGE)
  create(
    @Param('weddingId') weddingId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateEventDto,
  ) {
    return this.events.create(weddingId, user, dto);
  }

  @Patch(':eventId')
  @RequireWeddingPermission(WeddingPermission.EVENTS_MANAGE)
  update(
    @Param('weddingId') weddingId: string,
    @Param('eventId') eventId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateEventDto,
  ) {
    return this.events.update(weddingId, eventId, user, dto);
  }

  @Delete(':eventId')
  @HttpCode(204)
  @RequireWeddingPermission(WeddingPermission.EVENTS_MANAGE)
  remove(
    @Param('weddingId') weddingId: string,
    @Param('eventId') eventId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.events.remove(weddingId, eventId, user);
  }
}
