/**
 * Multi-wedding isolation and role tests (spec §4, §18 acceptance #1-#6;
 * test scenarios 1 and 2).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCOUNTS,
  Client,
  signIn,
  startTestEnvironment,
  type TestEnv,
} from './helpers.mts';

let env: TestEnv;
const abebe = new Client();
const dawit = new Client();
const admin = new Client();
const organizer = new Client();
let weddingA = '';
let weddingB = '';

before(async () => {
  env = await startTestEnvironment();
  await signIn(env, abebe, ACCOUNTS.abebe.email, ACCOUNTS.abebe.password);
  await signIn(env, dawit, ACCOUNTS.dawit.email, ACCOUNTS.dawit.password);
  await signIn(env, admin, ACCOUNTS.admin.email, ACCOUNTS.admin.password);
  await signIn(env, organizer, ACCOUNTS.organizer.email, ACCOUNTS.organizer.password);
  weddingA = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Abebe' } })).id;
  weddingB = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Dawit' } })).id;
});

after(async () => {
  await env?.stop();
});

describe('anonymous access', () => {
  it('is refused on every protected route', async () => {
    const anon = new Client();
    for (const p of ['/me', '/weddings', `/weddings/${weddingA}`, '/admin/stats']) {
      assert.equal((await anon.get(p)).status, 401, p);
    }
  });
});

describe('wedding owners', () => {
  it('see only their own wedding', async () => {
    const a = await abebe.get('/weddings');
    assert.equal(a.status, 200);
    assert.deepEqual(a.json.data.map((w: { id: string }) => w.id), [weddingA]);

    const selector = await abebe.get('/weddings/selector/mine');
    assert.deepEqual(selector.json.map((w: { id: string }) => w.id), [weddingA]);
  });

  it("cannot read another couple's wedding by changing the ID", async () => {
    assert.equal((await abebe.get(`/weddings/${weddingB}`)).status, 403);
    assert.equal((await abebe.get(`/weddings/${weddingB}/dashboard`)).status, 403);
  });

  it("cannot edit another couple's wedding", async () => {
    const r = await abebe.patch(`/weddings/${weddingB}`, { title: 'Hacked' });
    assert.equal(r.status, 403);
    const b = await env.prisma.wedding.findUniqueOrThrow({ where: { id: weddingB } });
    assert.notEqual(b.title, 'Hacked');
  });

  it('cannot open platform statistics', async () => {
    assert.equal((await abebe.get('/admin/stats')).status, 403);
  });

  it('get a dashboard computed from their own records', async () => {
    const d = await abebe.get(`/weddings/${weddingA}/dashboard`);
    assert.equal(d.status, 200);
    assert.equal(d.json.guests, await env.prisma.guest.count({ where: { weddingId: weddingA } }));
    assert.equal(
      d.json.invitations,
      await env.prisma.invitation.count({ where: { weddingId: weddingA } }),
    );
  });
});

describe('organizer role', () => {
  it('sees every wedding it was added to', async () => {
    const r = await organizer.get('/weddings');
    assert.equal(r.json.data.length, 3);
  });

  it('cannot edit wedding details without the WEDDING_EDIT permission', async () => {
    const r = await organizer.patch(`/weddings/${weddingA}`, { title: 'Changed' });
    assert.equal(r.status, 403);
  });
});

describe('super admin', () => {
  it('reads platform statistics and every wedding', async () => {
    const stats = await admin.get('/admin/stats');
    assert.equal(stats.status, 200);
    assert.equal(stats.json.weddings.total, await env.prisma.wedding.count());

    const list = await admin.get('/weddings');
    assert.equal(list.json.data.length, await env.prisma.wedding.count());
    assert.equal((await admin.get(`/weddings/${weddingB}/dashboard`)).status, 200);
  });
});

describe('creating a wedding', () => {
  it('makes the creator its owner without touching other weddings', async () => {
    const before = await env.prisma.wedding.findUniqueOrThrow({ where: { id: weddingB } });

    const r = await abebe.post('/weddings', {
      title: 'Second celebration',
      groomName: 'Abebe',
      brideName: 'Hana',
      date: '2027-06-01T00:00:00.000Z',
    });
    assert.equal(r.status, 201);

    const membership = await env.prisma.weddingMembership.findFirstOrThrow({
      where: { weddingId: r.json.id, user: { email: ACCOUNTS.abebe.email } },
    });
    assert.equal(membership.role, 'OWNER');

    assert.equal((await abebe.get('/weddings')).json.data.length, 2);
    const dawitList = await dawit.get('/weddings');
    assert.deepEqual(dawitList.json.data.map((w: { id: string }) => w.id), [weddingB]);

    const after = await env.prisma.wedding.findUniqueOrThrow({ where: { id: weddingB } });
    assert.deepEqual(after, before, 'other wedding unchanged');
  });

  it('rejects a wedding without required fields', async () => {
    const r = await abebe.post('/weddings', { title: 'Missing names' });
    assert.equal(r.status, 400);
  });
});
