/**
 * Wedding events (slice 1, spec §4.2): CRUD, end-after-start validation,
 * EVENTS_MANAGE enforcement, and wedding isolation on every route.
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
const organizer = new Client();
const staff = new Client();
let weddingA = '';
let weddingB = '';
let eventB = '';

const STAFF = { email: 'staff-events@wedlink.dev', password: 'password123', name: 'Door Staff' };

before(async () => {
  env = await startTestEnvironment();
  await signIn(env, abebe, ACCOUNTS.abebe.email, ACCOUNTS.abebe.password);
  await signIn(env, dawit, ACCOUNTS.dawit.email, ACCOUNTS.dawit.password);
  await signIn(env, organizer, ACCOUNTS.organizer.email, ACCOUNTS.organizer.password);
  weddingA = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Abebe' } })).id;
  weddingB = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Dawit' } })).id;
  eventB = (
    await env.prisma.weddingEvent.findFirstOrThrow({ where: { weddingId: weddingB } })
  ).id;

  // A wedding member whose role lacks EVENTS_MANAGE (entrance staff on wedding A).
  await env.prisma.rateLimit.deleteMany();
  const signUp = await new Client().post('/auth/sign-up/email', STAFF);
  assert.equal(signUp.status, 200, signUp.text);
  const user = await env.prisma.user.findUniqueOrThrow({ where: { email: STAFF.email } });
  await env.prisma.weddingMembership.create({
    data: {
      userId: user.id,
      weddingId: weddingA,
      role: 'ENTRANCE_STAFF',
      permissions: ['CHECKIN_SCAN', 'GUESTS_VIEW'],
    },
  });
  await signIn(env, staff, STAFF.email, STAFF.password);
});

after(async () => {
  await env?.stop();
});

const base = (weddingId: string) => `/weddings/${weddingId}/events`;

describe('event CRUD by the owner', () => {
  let id = '';

  it('refuses a weddingId smuggled into the body', async () => {
    const r = await abebe.post(base(weddingA), {
      name: 'Smuggled',
      startsAt: '2026-12-19T17:00:00.000Z',
      weddingId: weddingB,
    });
    assert.equal(r.status, 400);
    assert.equal(await env.prisma.weddingEvent.count({ where: { name: 'Smuggled' } }), 0);
  });

  it('creates an event', async () => {
    const r = await abebe.post(base(weddingA), {
      name: 'Henna Night',
      startsAt: '2026-12-19T17:00:00.000Z',
      endsAt: '2026-12-19T22:00:00.000Z',
      venueName: 'Family home',
      openToAllGuests: true,
    });
    assert.equal(r.status, 201, r.text);
    id = r.json.id;
    assert.equal(r.json.weddingId, weddingA);
    assert.equal(r.json.name, 'Henna Night');
    assert.equal(r.json.openToAllGuests, true);
    assert.equal(r.json.venueName, 'Family home');
  });

  it('lists events in start order, including the new one', async () => {
    const r = await abebe.get(base(weddingA));
    assert.equal(r.status, 200);
    const names = r.json.map((e: { name: string }) => e.name);
    assert.ok(names.includes('Henna Night'));
    const starts = r.json.map((e: { startsAt: string }) => Date.parse(e.startsAt));
    assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
    assert.ok(r.json.every((e: { weddingId: string }) => e.weddingId === weddingA));
  });

  it('reads one event', async () => {
    const r = await abebe.get(`${base(weddingA)}/${id}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.id, id);
  });

  it('updates an event and can clear the end time', async () => {
    const r = await abebe.patch(`${base(weddingA)}/${id}`, {
      name: 'Henna & Music Night',
      openToAllGuests: false,
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.name, 'Henna & Music Night');
    assert.equal(r.json.openToAllGuests, false);
    assert.equal(r.json.venueName, 'Family home', 'untouched fields keep their value');

    const cleared = await abebe.patch(`${base(weddingA)}/${id}`, { endsAt: null });
    assert.equal(cleared.status, 200, cleared.text);
    assert.equal(cleared.json.endsAt, null);
  });

  it('deletes an event', async () => {
    const r = await abebe.delete(`${base(weddingA)}/${id}`);
    assert.equal(r.status, 204);
    assert.equal(await env.prisma.weddingEvent.count({ where: { id } }), 0);
    assert.equal((await abebe.get(`${base(weddingA)}/${id}`)).status, 404);
  });
});

describe('validation', () => {
  it('rejects an end time before or equal to the start time on create', async () => {
    for (const endsAt of ['2026-12-20T15:00:00.000Z', '2026-12-20T16:00:00.000Z']) {
      const r = await abebe.post(base(weddingA), {
        name: 'Backwards',
        startsAt: '2026-12-20T16:00:00.000Z',
        endsAt,
      });
      assert.equal(r.status, 400, endsAt);
    }
  });

  it('rejects an update that moves the start after the stored end', async () => {
    const created = await abebe.post(base(weddingA), {
      name: 'Dinner',
      startsAt: '2026-12-20T18:00:00.000Z',
      endsAt: '2026-12-20T20:00:00.000Z',
    });
    assert.equal(created.status, 201);
    const r = await abebe.patch(`${base(weddingA)}/${created.json.id}`, {
      startsAt: '2026-12-20T21:00:00.000Z',
    });
    assert.equal(r.status, 400);
    const stored = await env.prisma.weddingEvent.findUniqueOrThrow({
      where: { id: created.json.id },
    });
    assert.equal(stored.startsAt.toISOString(), '2026-12-20T18:00:00.000Z');
  });

  it('rejects missing name, bad dates and unknown types', async () => {
    assert.equal((await abebe.post(base(weddingA), { startsAt: '2026-12-20T16:00:00Z' })).status, 400);
    assert.equal((await abebe.post(base(weddingA), { name: 'X', startsAt: 'tomorrow' })).status, 400);
    assert.equal(
      (await abebe.post(base(weddingA), { name: 'X', startsAt: '2026-12-20T16:00:00Z', openToAllGuests: 'yes' })).status,
      400,
    );
  });
});

describe('wedding isolation', () => {
  it("owner A gets 403 on every route of wedding B's events", async () => {
    assert.equal((await abebe.get(base(weddingB))).status, 403);
    assert.equal((await abebe.get(`${base(weddingB)}/${eventB}`)).status, 403);
    assert.equal(
      (await abebe.post(base(weddingB), { name: 'Intruder', startsAt: '2027-01-15T10:00:00Z' })).status,
      403,
    );
    assert.equal((await abebe.patch(`${base(weddingB)}/${eventB}`, { name: 'Hacked' })).status, 403);
    assert.equal((await abebe.delete(`${base(weddingB)}/${eventB}`)).status, 403);
  });

  it("owner A cannot reach wedding B's event through wedding A's URL", async () => {
    assert.equal((await abebe.get(`${base(weddingA)}/${eventB}`)).status, 404);
    assert.equal((await abebe.patch(`${base(weddingA)}/${eventB}`, { name: 'Hacked' })).status, 404);
    assert.equal((await abebe.delete(`${base(weddingA)}/${eventB}`)).status, 404);
    const stored = await env.prisma.weddingEvent.findUniqueOrThrow({ where: { id: eventB } });
    assert.notEqual(stored.name, 'Hacked');
  });

  it("deleting an event never touches another wedding's data", async () => {
    const snapshotB = async () => ({
      events: await env.prisma.weddingEvent.findMany({ where: { weddingId: weddingB }, orderBy: { id: 'asc' } }),
      links: await env.prisma.invitationEvent.findMany({
        where: { event: { weddingId: weddingB } },
        orderBy: [{ invitationId: 'asc' }, { eventId: 'asc' }],
      }),
      invitations: await env.prisma.invitation.count({ where: { weddingId: weddingB } }),
    });
    const before = await snapshotB();
    assert.ok(before.links.length > 0, 'seed links invitations to wedding B events');

    // Delete a seeded wedding-A event that invitations are linked to.
    const ceremonyA = await env.prisma.weddingEvent.findFirstOrThrow({
      where: { weddingId: weddingA, name: 'Wedding Ceremony' },
    });
    const linkedA = await env.prisma.invitationEvent.count({ where: { eventId: ceremonyA.id } });
    assert.ok(linkedA > 0);
    const invitationsA = await env.prisma.invitation.count({ where: { weddingId: weddingA } });

    // Failed cross-wedding attempts first, then the legitimate delete.
    await abebe.delete(`${base(weddingB)}/${eventB}`);
    await abebe.delete(`${base(weddingA)}/${eventB}`);
    const r = await abebe.delete(`${base(weddingA)}/${ceremonyA.id}`);
    assert.equal(r.status, 204);

    assert.deepEqual(await snapshotB(), before, 'wedding B unchanged');
    assert.equal(await env.prisma.invitationEvent.count({ where: { eventId: ceremonyA.id } }), 0);
    assert.equal(
      await env.prisma.invitation.count({ where: { weddingId: weddingA } }),
      invitationsA,
      'invitations survive; only their link to the event goes',
    );
  });

  it('wedding B owner still manages their own events', async () => {
    const r = await dawit.patch(`${base(weddingB)}/${eventB}`, { venueName: 'Hyatt Regency Ballroom' });
    assert.equal(r.status, 200, r.text);
  });
});

describe('permissions', () => {
  it('a member without EVENTS_MANAGE can read but not change events', async () => {
    const list = await staff.get(base(weddingA));
    assert.equal(list.status, 200);
    const target = list.json[0].id as string;
    const before = await env.prisma.weddingEvent.findUniqueOrThrow({ where: { id: target } });

    assert.equal(
      (await staff.post(base(weddingA), { name: 'Staff party', startsAt: '2026-12-20T23:00:00Z' })).status,
      403,
    );
    assert.equal((await staff.patch(`${base(weddingA)}/${target}`, { name: 'Changed' })).status, 403);
    assert.equal((await staff.delete(`${base(weddingA)}/${target}`)).status, 403);

    const after = await env.prisma.weddingEvent.findUniqueOrThrow({ where: { id: target } });
    assert.deepEqual(after, before);
    assert.equal(
      await env.prisma.weddingEvent.count({ where: { weddingId: weddingA, name: 'Staff party' } }),
      0,
    );
  });

  it('the wedding page reports the caller permissions', async () => {
    const s = await staff.get(`/weddings/${weddingA}`);
    assert.equal(s.json.access.role, 'ENTRANCE_STAFF');
    assert.ok(!s.json.access.permissions.includes('EVENTS_MANAGE'));
    const o = await abebe.get(`/weddings/${weddingA}`);
    assert.ok(o.json.access.permissions.includes('EVENTS_MANAGE'));
  });

  it('an organizer granted EVENTS_MANAGE can create events', async () => {
    const r = await organizer.post(base(weddingA), {
      name: 'Rehearsal',
      startsAt: '2026-12-18T15:00:00.000Z',
    });
    assert.equal(r.status, 201, r.text);
  });

  it('anonymous callers get 401', async () => {
    assert.equal((await new Client().get(base(weddingA))).status, 401);
  });
});

describe('attendance protection', () => {
  it('refuses to delete an event that already has check-in records', async () => {
    const event = await env.prisma.weddingEvent.findFirstOrThrow({
      where: { weddingId: weddingA, name: 'Reception' },
    });
    const invitation = await env.prisma.invitation.findFirstOrThrow({ where: { weddingId: weddingA } });
    const owner = await env.prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.abebe.email } });
    await env.prisma.checkInRecord.create({
      data: {
        weddingId: weddingA,
        eventId: event.id,
        invitationId: invitation.id,
        staffUserId: owner.id,
        result: 'ADMITTED',
      },
    });

    const r = await abebe.delete(`${base(weddingA)}/${event.id}`);
    assert.equal(r.status, 409);
    assert.equal(await env.prisma.weddingEvent.count({ where: { id: event.id } }), 1);
    assert.equal(await env.prisma.checkInRecord.count({ where: { eventId: event.id } }), 1);
  });
});
