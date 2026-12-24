import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { json, type Request, type Response } from 'express';
import { toNodeHandler } from 'better-auth/node';
import { AppModule } from './app.module';
import { BETTER_AUTH } from './auth/auth.constants';
import { CLIENT_IP_HEADER, type Auth } from './auth/auth';

async function bootstrap() {
  // Body parsing is disabled here and re-enabled below, AFTER the Better Auth
  // handler, because Better Auth must read the raw request body itself.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });

  // Whether to read the client IP (used for rate limiting) from
  // X-Forwarded-For. Default false: the Next.js proxy forwards whatever
  // X-Forwarded-For the client sent and adds nothing, so trusting it would let
  // an attacker fake a new IP on every login attempt. With false, all traffic
  // arriving through Next.js shares one counter: safe, but strict.
  // In production, put a reverse proxy in front of Next.js that OVERWRITES
  // X-Forwarded-For with the real client address (nginx:
  // `proxy_set_header X-Forwarded-For $remote_addr;`), then set TRUST_PROXY=1.
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY ?? 'false'));

  const origin = (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim());
  app.enableCors({ origin, credentials: true });

  // Better Auth: sign-up, sign-in, sign-out, session, rate limiting.
  const auth = app.get<Auth>(BETTER_AUTH);
  const authHandler = toNodeHandler(auth);
  app
    .getHttpAdapter()
    .getInstance()
    .all('/api/auth/*', (req: Request, res: Response) => {
      // Replace anything the client sent with the IP Express derived using
      // the trust-proxy rules above, so rate limits cannot be dodged.
      req.headers[CLIENT_IP_HEADER] = req.ip ?? req.socket.remoteAddress ?? '';
      return authHandler(req, res);
    });

  // Guest import preview/confirm send back the parsed rows of a file of up to
  // GUEST_IMPORT_LIMITS.maxFileBytes (2 MB). As JSON that can exceed 1 MB, so
  // these two routes get a larger limit. Registered first: once a body is
  // parsed, the general parser below skips it.
  app.use('/api/weddings/:weddingId/guests/import', json({ limit: '6mb' }));
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '1mb' });

  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = Number(process.env.API_PORT ?? 4100);
  // Loopback only by default: browsers reach the API through the Next.js proxy,
  // never directly. Set API_HOST=0.0.0.0 only inside a private network/container.
  const host = process.env.API_HOST ?? '127.0.0.1';
  await app.listen(port, host);
  // eslint-disable-next-line no-console
  console.log(`WedLink API listening on http://${host}:${port}/api`);
}

/**
 * Express treats a string as a list of trusted IPs, so "1" must become the
 * number 1 (hop count). Accepts a hop count, "true"/"false", or IP/CIDR list.
 */
function parseTrustProxy(value: string): number | boolean | string {
  const v = value.trim();
  if (/^\d+$/.test(v)) return Number(v);
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}

bootstrap();
