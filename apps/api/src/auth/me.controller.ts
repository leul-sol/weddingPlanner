import { Controller, Get, UseGuards } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SessionAuthGuard } from './session-auth.guard';
import { CurrentUser } from './current-user.decorator';
import { AuthUser } from './auth.types';

/**
 * Current user profile for the web app. Lives at /api/me because /api/auth/*
 * belongs to Better Auth.
 */
@Controller('me')
@UseGuards(SessionAuthGuard)
export class MeController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  me(@CurrentUser() user: AuthUser) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: {
        id: true,
        email: true,
        name: true,
        platformRole: true,
        createdAt: true,
      },
    });
  }
}
