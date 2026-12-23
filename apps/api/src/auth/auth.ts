import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APIError } from 'better-auth/api';
import type { PrismaClient } from '@prisma/client';

/**
 * Better Auth configuration for WedLink.
 *
 * Better Auth owns sign-up, sign-in, sign-out and session handling. Its routes
 * are served at /api/auth/* (mounted in main.ts). WedLink's own authorization
 * (platform roles, wedding memberships, permissions) is layered on top by
 * SessionAuthGuard, PlatformRolesGuard and WeddingAccessGuard.
 *
 * Security choices, and why:
 *  - Server-side sessions in Postgres, cookie cache OFF: sign-out and
 *    revocation take effect immediately on every device.
 *  - Rate limiting ON in every environment, stored in Postgres so limits
 *    survive restarts and are shared by multiple API instances.
 *  - autoSignIn OFF at sign-up: the sign-up endpoint answers the same way
 *    whether or not the email is already registered (no account enumeration).
 *  - platformRole / isActive are server-owned (input: false): a sign-up
 *    request can never make itself SUPER_ADMIN.
 *  - Passwords hashed with scrypt (Better Auth default, OWASP-recommended).
 */

/** Header main.ts sets from the real client IP; used for rate limiting. */
export const CLIENT_IP_HEADER = 'x-wedlink-client-ip';

const PLACEHOLDER_SECRET = 'dev_only_change_me_to_a_long_random_value_0000';

function requireSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      'BETTER_AUTH_SECRET must be set and at least 32 characters. ' +
        'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"',
    );
  }
  if (process.env.NODE_ENV === 'production' && secret === PLACEHOLDER_SECRET) {
    throw new Error(
      'BETTER_AUTH_SECRET is still the .env.example placeholder. Set a real secret for production.',
    );
  }
  return secret;
}

function trustedOrigins(): string[] {
  return (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

export function createAuth(prisma: PrismaClient) {
  const isProduction = process.env.NODE_ENV === 'production';

  return betterAuth({
    appName: 'WedLink',
    // Public origin the browser talks to (the Next.js app proxies /api/*).
    baseURL: process.env.BETTER_AUTH_URL ?? 'http://localhost:3000',
    basePath: '/api/auth',
    secret: requireSecret(),
    trustedOrigins: trustedOrigins(),

    database: prismaAdapter(prisma, {
      provider: 'postgresql',
      transaction: true,
    }),

    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      // TODO(Phase 5): enable password reset and email verification once a
      // real email provider is configured (spec §17 "Password recovery").
      // Do not wire these to the mock notification service: it would log
      // reset links instead of delivering them.
    },

    user: {
      additionalFields: {
        platformRole: {
          type: ['SUPER_ADMIN', 'USER'],
          required: false,
          defaultValue: 'USER',
          input: false,
        },
        isActive: {
          type: 'boolean',
          required: false,
          defaultValue: true,
          input: false,
        },
      },
    },

    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // extend expiry at most once per day of use
      // cookieCache intentionally left disabled: every request checks the
      // session in the database, so revoked sessions stop working at once.
    },

    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-up/email': { window: 60, max: 3 },
      },
    },

    advanced: {
      // Explicit on purpose: Better Auth turns the origin (CSRF) check OFF
      // when NODE_ENV=test unless this is set, so tests would not exercise
      // the same protection production runs with.
      disableOriginCheck: false,
      cookiePrefix: 'wedlink',
      useSecureCookies: isProduction,
      ipAddress: {
        // main.ts overwrites this header with the client IP Express computed,
        // so a client cannot spoof it to dodge rate limits.
        ipAddressHeaders: [CLIENT_IP_HEADER],
      },
    },

    databaseHooks: {
      session: {
        create: {
          // Deactivated users cannot start a new session.
          before: async (session) => {
            const user = await prisma.user.findUnique({
              where: { id: session.userId },
              select: { isActive: true },
            });
            if (!user || !user.isActive) {
              throw new APIError('FORBIDDEN', {
                message: 'This account is disabled.',
              });
            }
            return { data: session };
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
