import { PlatformRole } from '@wedlink/shared';

/** Authenticated user attached to the request after SessionAuthGuard runs. */
export interface AuthUser {
  id: string;
  email: string;
  platformRole: PlatformRole;
}
