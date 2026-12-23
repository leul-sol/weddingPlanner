/**
 * Authentication security tests: sign-up, sign-in, session refresh, sign-out,
 * deactivated accounts, CSRF origin checks and brute-force rate limiting.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCOUNTS,
  Client,
  SESSION_COOKIE,
  signIn,
  startTestEnvironment,
  type TestEnv,
} from './helpers.mts';

let env: TestEnv;

before(async () => {
  env = await startTestEnvironment();
});

after(async () => {
  await env?.stop();
});

/** Days until the user's newest session expires. */
async function sessionDaysLeft(email: string): Promise<number> {
  const s = await env.prisma.session.findFirstOrThrow({
    where: { user: { email } },
    orderBy: { updatedAt: 'desc' },
  });
  return (s.expiresAt.getTime() - Date.now()) / 86_400_000;
}

describe('sign in', () => {
  it('accepts the correct password and sets a hardened session cookie', async () => {
    const c = new Client();
    const r = await signIn(env, c, ACCOUNTS.abebe.email, ACCOUNTS.abebe.password);
    assert.equal(r.status, 200);

    const cookie = r.headers
      .getSetCookie()
      .find((h) => h.startsWith(`${SESSION_COOKIE}=`));
    assert.ok(cookie, 'session cookie is set');
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.doesNotMatch(r.text, /password/i, 'response never exposes the hash');

    const me = await c.get('/me');
    assert.equal(me.status, 200);
    assert.equal(me.json.email, ACCOUNTS.abebe.email);
    assert.equal(me.json.platformRole, 'USER');
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrong = await signIn(env, new Client(), ACCOUNTS.abebe.email, 'wrong-password');
    const unknown = await signIn(env, new Client(), 'nobody@wedlink.dev', 'wrong-password');
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, wrong.status);
    assert.equal(unknown.json.message, wrong.json.message);
  });

  it('refuses sign-in requests from an untrusted origin (CSRF)', async () => {
    await env.prisma.rateLimit.deleteMany();
    const r = await new Client().post(
      '/auth/sign-in/email',
      ACCOUNTS.abebe,
      { origin: 'http://evil.example' },
    );
    assert.equal(r.status, 403);
  });
});

describe('sign up', () => {
  const email = 'newcouple@wedlink.dev';

  it('creates a normal user that cannot grant itself SUPER_ADMIN', async () => {
    await env.prisma.user.deleteMany({ where: { email } });
    await env.prisma.rateLimit.deleteMany();
    const c = new Client();
    const r = await c.post('/auth/sign-up/email', {
      name: 'New Couple',
      email,
      password: 'a-strong-pass-1',
      platformRole: 'SUPER_ADMIN',
    });
    assert.equal(r.status, 200);

    const user = await env.prisma.user.findUniqueOrThrow({
      where: { email },
      include: { accounts: true },
    });
    assert.equal(user.platformRole, 'USER');
    const hash = user.accounts[0]?.password ?? '';
    assert.notEqual(hash, 'a-strong-pass-1');
    assert.match(hash, /^[0-9a-f]+:[0-9a-f]+$/, 'scrypt salt:hash');

    const signedIn = await signIn(env, c, email, 'a-strong-pass-1');
    assert.equal(signedIn.status, 200);
  });

  it('answers the same for an existing email and leaves that account alone', async () => {
    await env.prisma.rateLimit.deleteMany();
    const r = await new Client().post('/auth/sign-up/email', {
      name: 'Someone',
      email: ACCOUNTS.abebe.email,
      password: 'another-pass-1',
    });
    assert.equal(r.status, 200, 'no account enumeration');
    assert.equal(
      await env.prisma.user.count({ where: { email: ACCOUNTS.abebe.email } }),
      1,
    );
    const stillWorks = await signIn(
      env,
      new Client(),
      ACCOUNTS.abebe.email,
      ACCOUNTS.abebe.password,
    );
    assert.equal(stillWorks.status, 200);
  });

  it('rejects passwords shorter than 8 characters', async () => {
    await env.prisma.rateLimit.deleteMany();
    const r = await new Client().post('/auth/sign-up/email', {
      name: 'Short',
      email: 'short@wedlink.dev',
      password: 'abc',
    });
    assert.equal(r.status, 400);
  });
});

describe('session lifetime', () => {
  it('lasts 7 days, is extended by use after 1 day, and expires', async () => {
    const c = new Client();
    await signIn(env, c, ACCOUNTS.admin.email, ACCOUNTS.admin.password);
    const initial = await sessionDaysLeft(ACCOUNTS.admin.email);
    assert.ok(initial > 6.9 && initial <= 7.01, `about 7 days, got ${initial}`);

    // Pretend it was last refreshed 2 days ago.
    await env.prisma.session.updateMany({
      where: { user: { email: ACCOUNTS.admin.email } },
      data: { expiresAt: new Date(Date.now() + 5 * 86_400_000) },
    });
    assert.equal((await c.get('/me')).status, 200);
    const extended = await sessionDaysLeft(ACCOUNTS.admin.email);
    assert.ok(extended > 6.9, `extended back to 7 days, got ${extended}`);

    await env.prisma.session.updateMany({
      where: { user: { email: ACCOUNTS.admin.email } },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    assert.equal((await c.get('/me')).status, 401);
  });
});

describe('sign out', () => {
  it('kills the session everywhere at once', async () => {
    const original = new Client();
    await signIn(env, original, ACCOUNTS.dawit.email, ACCOUNTS.dawit.password);
    const raw = original.cookies.get(SESSION_COOKIE);
    assert.ok(raw, 'signed in');

    // Someone who copied the cookie (another device, or an attacker).
    const copy = new Client();
    copy.cookies.set(SESSION_COOKIE, raw);
    assert.equal((await copy.get('/me')).status, 200);

    assert.equal((await original.post('/auth/sign-out')).status, 200);
    assert.equal((await copy.get('/me')).status, 401);

    const token = decodeURIComponent(raw).split('.')[0];
    assert.equal(await env.prisma.session.count({ where: { token } }), 0);
  });
});

describe('deactivated account', () => {
  it('loses its live session and cannot sign in again', async () => {
    const c = new Client();
    await signIn(env, c, ACCOUNTS.michael.email, ACCOUNTS.michael.password);
    await env.prisma.user.update({
      where: { email: ACCOUNTS.michael.email },
      data: { isActive: false },
    });
    try {
      assert.equal((await c.get('/me')).status, 401);
      const again = await signIn(
        env,
        new Client(),
        ACCOUNTS.michael.email,
        ACCOUNTS.michael.password,
      );
      assert.equal(again.status, 403);
    } finally {
      await env.prisma.user.update({
        where: { email: ACCOUNTS.michael.email },
        data: { isActive: true },
      });
    }
  });
});

describe('brute-force protection', () => {
  it('blocks the 6th sign-in attempt in a minute, even with faked IP headers', async () => {
    await env.prisma.rateLimit.deleteMany();
    const codes: number[] = [];
    for (let i = 1; i <= 7; i++) {
      const r = await new Client().post(
        '/auth/sign-in/email',
        { email: ACCOUNTS.abebe.email, password: `guess-${i}` },
        // Each attempt pretends to come from a new address.
        { 'x-wedlink-client-ip': `203.0.113.${i}`, 'x-forwarded-for': `198.51.100.${i}` },
      );
      codes.push(r.status);
    }
    assert.deepEqual(codes, [401, 401, 401, 401, 401, 429, 429]);

    const correct = await new Client().post('/auth/sign-in/email', ACCOUNTS.abebe);
    assert.equal(correct.status, 429, 'correct password also waits');

    const keys = await env.prisma.rateLimit.findMany({ select: { key: true } });
    assert.ok(
      keys.every((k) => !/203\.0\.113|198\.51\.100/.test(k.key)),
      `faked addresses must not become counters: ${keys.map((k) => k.key).join(', ')}`,
    );
    await env.prisma.rateLimit.deleteMany();
  });
});
