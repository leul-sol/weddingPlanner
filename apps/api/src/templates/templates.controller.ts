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
import { TemplatesService } from './templates.service';
import { CustomizeTemplateDto, UpdateTemplateDto } from './dto/template.dto';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { WeddingAccessGuard } from '../auth/wedding-access.guard';
import { RequireWeddingPermission } from '../auth/require-wedding-permission.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth.types';

@Controller('templates')
@UseGuards(SessionAuthGuard)
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  /** Global template library: any signed-in user may browse it. */
  @Get()
  list() {
    return this.templates.list();
  }
}

/** The invitation designer of one wedding (spec §5.1). All routes need WEDDING_EDIT. */
@Controller('weddings/:weddingId/templates')
@UseGuards(SessionAuthGuard, WeddingAccessGuard)
export class WeddingTemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @RequireWeddingPermission(WeddingPermission.WEDDING_EDIT)
  list(@Param('weddingId') weddingId: string) {
    return this.templates.forWedding(weddingId);
  }

  /** Copy a template into this wedding so it can be edited. */
  @Post(':templateId/customize')
  @RequireWeddingPermission(WeddingPermission.WEDDING_EDIT)
  customize(
    @Param('weddingId') weddingId: string,
    @Param('templateId') templateId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: CustomizeTemplateDto,
  ) {
    return this.templates.customizeForWedding(weddingId, templateId, user, dto);
  }

  @Patch(':templateId')
  @RequireWeddingPermission(WeddingPermission.WEDDING_EDIT)
  update(
    @Param('weddingId') weddingId: string,
    @Param('templateId') templateId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateTemplateDto,
  ) {
    return this.templates.update(weddingId, templateId, user, dto);
  }

  @Delete(':templateId')
  @HttpCode(204)
  @RequireWeddingPermission(WeddingPermission.WEDDING_EDIT)
  remove(
    @Param('weddingId') weddingId: string,
    @Param('templateId') templateId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.templates.remove(weddingId, templateId, user);
  }

  /** Make this the design guests see. */
  @Post(':templateId/use')
  @HttpCode(200)
  @RequireWeddingPermission(WeddingPermission.WEDDING_EDIT)
  use(
    @Param('weddingId') weddingId: string,
    @Param('templateId') templateId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.templates.use(weddingId, templateId, user);
  }
}
