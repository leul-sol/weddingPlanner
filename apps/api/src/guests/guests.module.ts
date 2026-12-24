import { Module } from '@nestjs/common';
import { GuestsService } from './guests.service';
import { GuestsController } from './guests.controller';
import { GuestImportService } from './guest-import.service';
import { GuestCategoriesService } from './guest-categories.service';
import { GuestCategoriesController } from './guest-categories.controller';
import { WeddingAccessGuard } from '../auth/wedding-access.guard';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  providers: [GuestsService, GuestImportService, GuestCategoriesService, WeddingAccessGuard],
  controllers: [GuestsController, GuestCategoriesController],
})
export class GuestsModule {}
