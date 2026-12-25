/**
 * End-to-end test helpers.
 *
 * Tests run the real built API (dist/main.js) against a separate database
 * named "<your db>_test", created automatically. Your development database is
 * never touched. Requests go over real HTTP with real Better Auth sessions;
 * nothing is mocked.
 *
 * Run with `pnpm test` (from the repo root or apps/api). Docker Postgres must
 * be running (`pnpm db:up`).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import prismaPkg from '@prisma/client';
import type { PrismaClient as PrismaClientType } from '@prisma/client';

const { PrismaClient } = prismaPkg;

/** Origin the browser app uses; Better Auth only trusts origins in CORS_ORIGIN. */
export const ORIGIN = 'http://localhost:3000';

const API_DIR = path.resolve(import.meta.dirname, '..');
const PORT = 4199;
export const BASE = `http://127.0.0.1:${PORT}/api`;

/** Derive the test database URL from DATABASE_URL by adding "_test". */
export function testDatabaseUrl(): string {
  const base = process.env.DATABASE_URL;
  if (!base) {
    throw new Error(
      'DATABASE_URL is not set. Copy .env.example to .env at the repo root.',
    );
  }
  const url = new URL(base);
  const name = url.pathname.replace(/^\//, '');
  url.pathname = '/' + (name.endsWith('_test') ? name : `${name}_test`);
  return url.toString();
}

async function ensureTestDatabase(testUrl: string): Promise<void> {
  const name = new URL(testUrl).pathname.slice(1);
  // Guard against ever pointing destructive test setup at a real database.
  if (!/^[a-z0-9_]+_test$/.test(name)) {
    throw new Error(`Refusing to use "${name}" as a test database.`);
  }
  const admin = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  try {
    const rows = await admin.$queryRaw<unknown[]>`
      SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (rows.length === 0) {
      await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    }
  } finally {
    await admin.$disconnect();
  }
}

function runNode(args: string[], env: NodeJS.ProcessEnv, label: string): void {
  const r = spawnSync(process.execPath, args, {
    cwd: API_DIR,
    env,
    encoding: 'utf8',
  });
  if (r.status !== 0) {
    throw new Error(`${label} failed:\n${r.stdout}\n${r.stderr}`);
  }
}

async function waitForHealth(
  child: ChildProcess,
  output: () => string,
): Promise<void> {
  // Cold starts can take well over 30 s on slower Windows machines (file
  // scanning of node_modules), which used to cancel whole suites.
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`API exited during startup:\n${output()}`);
    }
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  child.kill();
  throw new Error(`API did not start within 90 seconds:\n${output()}`);
}

export interface TestEnv {
  prisma: PrismaClientType;
  stop: () => Promise<void>;
}

/**
 * Migrate + reseed the test database, then start the built API on port 4199.
 * Call from a `before()` hook and call `stop()` from `after()`.
 */
export async function startTestEnvironment(): Promise<TestEnv> {
  const testUrl = testDatabaseUrl();
  await ensureTestDatabase(testUrl);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: testUrl,
    NODE_ENV: 'test',
    API_PORT: String(PORT),
    API_HOST: '127.0.0.1',
    CORS_ORIGIN: ORIGIN,
    BETTER_AUTH_URL: ORIGIN,
    BETTER_AUTH_SECRET: randomBytes(32).toString('base64'),
    TRUST_PROXY: 'false',
  };

  runNode(
    [path.join(API_DIR, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
    env,
    'prisma migrate deploy',
  );
  runNode(
    [path.join(API_DIR, 'node_modules/ts-node/dist/bin.js'), 'prisma/seed.ts'],
    env,
    'seed',
  );

  const child = spawn(process.execPath, ['dist/main.js'], {
    cwd: API_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout?.on('data', (d) => (output += d));
  child.stderr?.on('data', (d) => (output += d));
  await waitForHealth(child, () => output);

  const prisma = new PrismaClient({ datasourceUrl: testUrl });
  return {
    prisma,
    stop: async () => {
      await prisma.$disconnect();
      child.kill();
    },
  };
}

export interface Res {
  status: number;
  headers: Headers;
  text: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  json: any;
}

/** A minimal browser-like HTTP client with its own cookie jar. */
export class Client {
  cookies = new Map<string, string>();

  async request(
    method: string,
    urlPath: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Res> {
    const h: Record<string, string> = { origin: ORIGIN, ...headers };
    if (this.cookies.size > 0) h.cookie = this.cookieHeader();
    if (body !== undefined) h['content-type'] = 'application/json';

    const res = await fetch(BASE + urlPath, {
      method,
      headers: h,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });

    for (const c of res.headers.getSetCookie()) {
      const pair = c.split(';')[0];
      const i = pair.indexOf('=');
      const name = pair.slice(0, i);
      const value = pair.slice(i + 1);
      if (value === '' || /max-age=0/i.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }

    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, headers: res.headers, text, json };
  }

  /** Multipart upload of one file, like a browser <input type="file">. */
  async upload(
    urlPath: string,
    fileName: string,
    bytes: Uint8Array,
    field = 'file',
  ): Promise<Res> {
    const form = new FormData();
    form.append(field, new Blob([bytes]), fileName);
    const h: Record<string, string> = { origin: ORIGIN };
    if (this.cookies.size > 0) h.cookie = this.cookieHeader();
    const res = await fetch(BASE + urlPath, { method: 'POST', headers: h, body: form });
    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, headers: res.headers, text, json };
  }

  /** GET returning the raw response bytes (file downloads). */
  async download(urlPath: string): Promise<{ status: number; headers: Headers; body: Buffer }> {
    const h: Record<string, string> = { origin: ORIGIN };
    if (this.cookies.size > 0) h.cookie = this.cookieHeader();
    const res = await fetch(BASE + urlPath, { headers: h });
    return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
  }

  get(urlPath: string, headers?: Record<string, string>): Promise<Res> {
    return this.request('GET', urlPath, undefined, headers);
  }

  post(
    urlPath: string,
    body: unknown = {},
    headers?: Record<string, string>,
  ): Promise<Res> {
    return this.request('POST', urlPath, body, headers);
  }

  patch(urlPath: string, body: unknown = {}): Promise<Res> {
    return this.request('PATCH', urlPath, body);
  }

  delete(urlPath: string): Promise<Res> {
    return this.request('DELETE', urlPath);
  }

  cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

/** The Better Auth session cookie name (cookiePrefix "wedlink"). */
export const SESSION_COOKIE = 'wedlink.session_token';

/** Reset rate-limit counters so ordinary sign-ins never trip the limiter. */
export async function signIn(
  env: TestEnv,
  client: Client,
  email: string,
  password: string,
): Promise<Res> {
  await env.prisma.rateLimit.deleteMany();
  return client.post('/auth/sign-in/email', { email, password });
}

/** Seeded development accounts (see prisma/seed.ts). */
export const ACCOUNTS = {
  admin: { email: 'admin@wedlink.dev', password: 'admin1234' },
  abebe: { email: 'abebe@wedlink.dev', password: 'password123' },
  dawit: { email: 'dawit@wedlink.dev', password: 'password123' },
  michael: { email: 'michael@wedlink.dev', password: 'password123' },
  organizer: { email: 'organizer@wedlink.dev', password: 'password123' },
} as const;
