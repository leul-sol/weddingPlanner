import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BETTER_AUTH } from './auth.constants';
import { createAuth } from './auth';
import { SessionAuthGuard } from './session-auth.guard';
import { MeController } from './me.controller';

/**
 * Provides the Better Auth instance (shared Prisma client) and the
 * SessionAuthGuard. Feature modules import this module to use the guard.
 */
@Module({
  providers: [
    {
      provide: BETTER_AUTH,
      useFactory: (prisma: PrismaService) => createAuth(prisma),
      inject: [PrismaService],
    },
    SessionAuthGuard,
  ],
  controllers: [MeController],
  exports: [BETTER_AUTH, SessionAuthGuard],
})
export class AuthModule {}
