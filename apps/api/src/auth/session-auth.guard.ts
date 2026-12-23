import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { PlatformRole } from '@wedlink/shared';
import { BETTER_AUTH } from './auth.constants';
import type { Auth } from './auth';
import { AuthUser } from './auth.types';

/**
 * Requires a valid Better Auth session. Looks the session up in the database
 * on every request (no cookie cache), so a signed-out or revoked session is
 * rejected immediately. Attaches the user to req.user for later guards and the
 * @CurrentUser() decorator.
 */
@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(@Inject(BETTER_AUTH) private readonly auth: Auth) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthUser }>();

    const result = await this.auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!result || result.user.isActive === false) {
      throw new UnauthorizedException('Not signed in');
    }

    req.user = {
      id: result.user.id,
      email: result.user.email,
      platformRole: result.user.platformRole as PlatformRole,
    };
    return true;
  }
}
