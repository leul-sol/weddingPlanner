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
import { GuestCategoriesService } from './guest-categories.service';
import { GuestCategoryDto } from './dto/guest.dto';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { WeddingAccessGuard } from '../auth/wedding-access.guard';
import { RequireWeddingPermission } from '../auth/require-wedding-permission.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth.types';

/** Per-wedding guest categories (spec §6.1). */
@Controller('weddings/:weddingId/guest-categories')
@UseGuards(SessionAuthGuard, WeddingAccessGuard)
export class GuestCategoriesController {
  constructor(private readonly categories: GuestCategoriesService) {}

  @Get()
  @RequireWeddingPermission(WeddingPermission.GUESTS_VIEW)
  list(@Param('weddingId') weddingId: string) {
    return this.categories.list(weddingId);
  }

  @Post()
  @RequireWeddingPermission(WeddingPermission.GUESTS_MANAGE)
  create(
    @Param('weddingId') weddingId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: GuestCategoryDto,
  ) {
    return this.categories.create(weddingId, user, dto.name);
  }

  @Patch(':categoryId')
  @RequireWeddingPermission(WeddingPermission.GUESTS_MANAGE)
  rename(
    @Param('weddingId') weddingId: string,
    @Param('categoryId') categoryId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: GuestCategoryDto,
  ) {
    return this.categories.rename(weddingId, categoryId, user, dto.name);
  }

  @Delete(':categoryId')
  @HttpCode(204)
  @RequireWeddingPermission(WeddingPermission.GUESTS_MANAGE)
  remove(
    @Param('weddingId') weddingId: string,
    @Param('categoryId') categoryId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.categories.remove(weddingId, categoryId, user);
  }
}
