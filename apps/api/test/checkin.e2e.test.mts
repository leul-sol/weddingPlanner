/**
 * Entrance check-in (slice 5, spec §8, test Scenarios 3–8): verify vs admit,
 * every rejection, per-event access, group allowances, named seats and door
 * additions, the main-guest rule, concurrent scans by several staff, retried
 * requests, manual search, live figures, the report, permissions and
 * wedding isolation.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, Client, ORIGIN, signIn, startTestEnvironment, type TestEnv } from './helpers.mts';

let env: TestEnv;
const abebe = new Client();
const dawit = new Client();
const staff = new Client();
const staff2 = new Client();
const photographer = new Client();
const anonymous = new Client();
let weddingA = '';
let weddingB = '';
let ceremonyA = '';
let receptionA = '';
let eventB = '';
let selam = { id: '', token: '' }; // individual, ceremony
let dawitGroup = { id: '', token: '' }; // group of 3, ceremony + reception
let tokenB = '';
let invitationB = '';

const door = (event: string, w = weddingA) => `/weddings/${w}/events/${event}/checkin`;

async function member(email: string, client: Client, role: string, permissions: string[]) {
  await env.prisma.rateLimit.deleteMany();
  const r = await new Client().post('/auth/sign-up/email', { email, password: 'password123', name: email });
  assert.equal(r.status, 200, r.text);
  const user = await env.prisma.user.findUniqueOrThrow({ where: { email } });
  await env.prisma.weddingMembership.create({
    data: { userId: user.id, weddingId: weddingA, role: role as never, permissions },
  });
  await signIn(env, client, email, 'password123');
}

before(async () => {
  env = await startTestEnvironment();
  await signIn(env, abebe, ACCOUNTS.abebe.email, ACCOUNTS.abebe.password);
  await signIn(env, dawit, ACCOUNTS.dawit.email, ACCOUNTS.dawit.password);
  weddingA = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Abebe' } })).id;
  weddingB = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Dawit' } })).id;
  const ev = (name: string) =>
    env.prisma.weddingEvent.findFirstOrThrow({ where: { weddingId: weddingA, name } });
  ceremonyA = (await ev('Wedding Ceremony')).id;
  receptionA = (await ev('Reception')).id;
  eventB = (await env.prisma.weddingEvent.findFirstOrThrow({ where: { weddingId: weddingB } })).id;
  const inv = (displayName: string) =>
    env.prisma.invitation.findFirstOrThrow({
      where: { weddingId: weddingA, displayName },
      select: { id: true, token: true },
    });
  selam = await inv('Selam Tesfaye');
  dawitGroup = await inv('Dawit Bekele');
  const b = await env.prisma.invitation.findFirstOrThrow({ where: { weddingId: weddingB } });
  tokenB = b.token;
  invitationB = b.id;

  await member('door1@wedlink.dev', staff, 'ENTRANCE_STAFF', ['CHECKIN_SCAN', 'GUESTS_VIEW']);
  await member('door2@wedlink.dev', staff2, 'ENTRANCE_STAFF', ['CHECKIN_SCAN']);
  await member('photo-door@wedlink.dev', photographer, 'PHOTOGRAPHER', ['MEDIA_UPLOAD']);
});

after(async () => {
  await env?.stop();
});

let guestNo = 0;
/** A new published invitation on wedding A. */
async function invitation(body: Record<string, unknown> = {}, publish = true) {
  const g = await abebe.post(`/weddings/${weddingA}/guests`, {
    firstName: `Door${++guestNo}`,
    lastName: 'Guest',
    phone: `09000${String(guestNo).padStart(5, '0')}`,
  });
  assert.equal(g.status, 201, g.text);
  const c = await abebe.post(`/weddings/${weddingA}/invitations`, {
    guestId: g.json.id,
    eventIds: [ceremonyA, receptionA],
    ...body,
  });
  assert.equal(c.status, 201, c.text);
  if (publish) {
    const p = await abebe.post(`/weddings/${weddingA}/invitations/${c.json.id}/publish`);
    assert.equal(p.status, 200, p.text);
  }
  const { token } = await env.prisma.invitation.findUniqueOrThrow({ where: { id: c.json.id } });
  return { id: c.json.id as string, token };
}

const records = (invitationId: string, eventId: string, result?: string) =>
  env.prisma.checkInRecord.count({ where: { invitationId, eventId, ...(result ? { result: result as never } : {}) } });

describe('scan an individual invitation', () => {
  it('verifies without admitting and never returns the token', async () => {
    const r = await staff.post(`${door(ceremonyA)}/verify`, { code: `${ORIGIN}/i/${selam.token}` });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.outcome, 'VALID');
    assert.equal(r.json.invitation.displayName, 'Selam Tesfaye');
    assert.equal(r.json.invitation.remaining, 1);
    assert.ok(!r.text.includes(selam.token));
    assert.equal(await records(selam.id, ceremonyA), 0, 'verify writes nothing');
  });

  it('admits once, then answers ALREADY_CHECKED_IN with the previous check-in', async () => {
    const first = await staff.post(`${door(ceremonyA)}/admit`, { code: selam.token, count: 1 });
    assert.equal(first.status, 200, first.text);
    assert.equal(first.json.outcome, 'ADMITTED');
    assert.equal(first.json.admittedNow, 1);
    assert.equal(first.json.invitation.remaining, 0);

    const again = await staff2.post(`${door(ceremonyA)}/admit`, { code: `${ORIGIN}/i/${selam.token}`, count: 1 });
    assert.equal(again.json.outcome, 'ALREADY_CHECKED_IN');
    assert.equal(again.json.admittedNow, 0);
    assert.equal(again.json.lastCheckIn.staffName, 'door1@wedlink.dev');

    const v = await staff.post(`${door(ceremonyA)}/verify`, { code: selam.token });
    assert.equal(v.json.outcome, 'ALREADY_CHECKED_IN');

    assert.equal(await records(selam.id, ceremonyA, 'ADMITTED'), 1);
    assert.equal(await records(selam.id, ceremonyA, 'REJECTED_ALLOWANCE_EXCEEDED'), 1, 'the repeat is recorded');
  });

  it('keeps allowances per event', async () => {
    const r = await staff.post(`${door(receptionA)}/verify`, { code: selam.token });
    assert.equal(r.json.outcome, 'REJECTED_WRONG_EVENT', 'Selam is invited to the ceremony only');
    assert.deepEqual(r.json.invitation.allowedEvents, ['Wedding Ceremony']);
    const admit = await staff.post(`${door(receptionA)}/admit`, { code: selam.token, count: 1 });
    assert.equal(admit.json.outcome, 'REJECTED_WRONG_EVENT');
    assert.equal(await records(selam.id, receptionA, 'ADMITTED'), 0);
    assert.equal(await records(selam.id, receptionA, 'REJECTED_WRONG_EVENT'), 1);
  });
});

describe('rejections', () => {
  it('rejects unknown codes without recording anything', async () => {
    const before = await env.prisma.checkInRecord.count();
    for (const code of ['A'.repeat(43), 'hello', `${ORIGIN}/i/${'B'.repeat(43)}`, 'https://evil.example/x', "'; --"]) {
      const r = await staff.post(`${door(ceremonyA)}/admit`, { code, count: 1 });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.outcome, 'REJECTED_UNKNOWN', code);
      assert.equal(r.json.invitation, null);
    }
    assert.equal(await env.prisma.checkInRecord.count(), before);
  });

  it('rejects another wedding’s invitation without revealing it', async () => {
    const r = await staff.post(`${door(ceremonyA)}/admit`, { code: tokenB, count: 1 });
    assert.equal(r.json.outcome, 'REJECTED_WRONG_WEDDING');
    assert.equal(r.json.invitation, null);
    const b = await env.prisma.invitation.findUniqueOrThrow({ where: { id: invitationB } });
    assert.ok(!r.text.includes(b.displayName));
    assert.ok(!r.text.includes(invitationB));
    assert.equal(await env.prisma.checkInRecord.count({ where: { invitationId: invitationB } }), 0);
  });

  it('rejects revoked, draft and replaced links', async () => {
    const revoked = await invitation();
    await abebe.post(`/weddings/${weddingA}/invitations/${revoked.id}/revoke`);
    const r = await staff.post(`${door(ceremonyA)}/admit`, { code: revoked.token, count: 1 });
    assert.equal(r.json.outcome, 'REJECTED_REVOKED');
    assert.match(r.json.message, /revoked/);
    assert.equal(await records(revoked.id, ceremonyA, 'REJECTED_REVOKED'), 1);
    assert.equal(await records(revoked.id, ceremonyA, 'ADMITTED'), 0);

    const draft = await invitation({}, false);
    const d = await staff.post(`${door(ceremonyA)}/verify`, { code: draft.token });
    assert.equal(d.json.outcome, 'REJECTED_REVOKED');
    assert.match(d.json.message, /not been published/);

    const replaced = await invitation();
    await abebe.post(`/weddings/${weddingA}/invitations/${replaced.id}/regenerate-token`);
    const old = await staff.post(`${door(ceremonyA)}/admit`, { code: replaced.token, count: 1 });
    assert.equal(old.json.outcome, 'REJECTED_UNKNOWN');
    const fresh = (await env.prisma.invitation.findUniqueOrThrow({ where: { id: replaced.id } })).token;
    assert.equal((await staff.post(`${door(ceremonyA)}/verify`, { code: fresh })).json.outcome, 'VALID');
  });

  it('refuses malformed requests', async () => {
    const cases = [
      {},
      { count: 1 },
      { code: selam.token, invitationId: selam.id, count: 1 },
      { code: selam.token, count: 0 },
      { code: selam.token, count: 1.5 },
      { code: selam.token, count: 101 },
      { code: selam.token, count: 1, requestId: 'bad id!' },
      { code: selam.token, count: 1, weddingId: weddingB },
    ];
    for (const body of cases) {
      const r = await staff.post(`${door(ceremonyA)}/admit`, body);
      assert.equal(r.status, 400, JSON.stringify(body));
    }
  });
});

describe('group invitations', () => {
  it('admits up to the allowance in several entries', async () => {
    const two = await staff.post(`${door(receptionA)}/admit`, { code: dawitGroup.token, count: 2 });
    assert.equal(two.json.outcome, 'ADMITTED');
    assert.equal(two.json.invitation.remaining, 1);

    const tooMany = await staff2.post(`${door(receptionA)}/admit`, { code: dawitGroup.token, count: 2 });
    assert.equal(tooMany.json.outcome, 'REJECTED_ALLOWANCE_EXCEEDED');
    assert.match(tooMany.json.message, /Only 1 of 3/);

    const last = await staff2.post(`${door(receptionA)}/admit`, { code: dawitGroup.token, count: 1 });
    assert.equal(last.json.outcome, 'ADMITTED');
    assert.equal(last.json.invitation.remaining, 0);
    assert.equal(await records(dawitGroup.id, receptionA, 'ADMITTED'), 3);

    // The ceremony allowance is separate.
    const ceremony = await staff.post(`${door(ceremonyA)}/verify`, { code: dawitGroup.token });
    assert.equal(ceremony.json.invitation.remaining, 3);
  });

  it('matches listed names to seats and refuses strangers unless door additions are allowed', async () => {
    const inv = await invitation({ type: 'GROUP', maxAttendees: 4, attendeeNames: ['Abel Kassa', 'Bina Tola'] });
    const abel = await staff.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 1, names: ['abel kassa'] });
    assert.equal(abel.json.outcome, 'ADMITTED', abel.text);
    const seats = abel.json.invitation.attendees;
    assert.deepEqual(
      seats.map((s: { name: string; checkedIn: boolean }) => [s.name, s.checkedIn]),
      [['Abel Kassa', true], ['Bina Tola', false]],
    );

    assert.equal((await staff.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 1, names: ['Abel Kassa'] })).status, 409);
    assert.equal((await staff.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 1, names: ['Stranger'] })).status, 400);
    assert.equal((await staff.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 1, names: ['A', 'B'] })).status, 400);
    assert.equal(await records(inv.id, ceremonyA, 'ADMITTED'), 1);

    // Listed names are locked once someone has entered.
    const rename = await abebe.patch(`/weddings/${weddingA}/invitations/${inv.id}`, { attendeeNames: ['Someone'] });
    assert.equal(rename.status, 409);

    await abebe.patch(`/weddings/${weddingA}/invitations/${inv.id}`, { allowDoorAddons: true });
    const added = await staff.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 2, names: ['Cousin Liya'] });
    assert.equal(added.json.outcome, 'ADMITTED', added.text);
    assert.deepEqual(added.json.invitation.doorNames, ['Cousin Liya']);
    assert.equal(added.json.invitation.remaining, 1);
  });

  it('requires the main guest for the first entry when the invitation says so', async () => {
    const inv = await invitation({ type: 'GROUP', maxAttendees: 3, mainGuestMustAttend: true });
    const without = await staff.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 2 });
    assert.equal(without.status, 400);
    assert.equal(await records(inv.id, ceremonyA), 0);
    const ok = await staff.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 2, mainGuestPresent: true });
    assert.equal(ok.json.outcome, 'ADMITTED');
    const later = await staff.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 1 });
    assert.equal(later.json.outcome, 'ADMITTED', 'only the first entry needs the main guest');
  });

  it('refuses lowering the allowance below people already admitted', async () => {
    const r = await abebe.patch(`/weddings/${weddingA}/invitations/${dawitGroup.id}`, { maxAttendees: 2 });
    assert.equal(r.status, 409);
  });
});

describe('several staff scanning at once', () => {
  it('admits an individual invitation exactly once', async () => {
    const inv = await invitation();
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        (i % 2 ? staff : staff2).post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 1 }),
      ),
    );
    assert.ok(results.every((r) => r.status === 200), results.map((r) => r.text).join('\n'));
    assert.equal(results.filter((r) => r.json.outcome === 'ADMITTED').length, 1);
    assert.equal(results.filter((r) => r.json.outcome === 'ALREADY_CHECKED_IN').length, 9);
    assert.equal(await records(inv.id, ceremonyA, 'ADMITTED'), 1);
  });

  it('never exceeds a group allowance', async () => {
    for (const [max, count, attempts] of [[5, 1, 12], [5, 3, 4], [7, 2, 8]]) {
      const inv = await invitation({ type: 'GROUP', maxAttendees: max });
      const results = await Promise.all(
        Array.from({ length: attempts }, (_, i) =>
          (i % 2 ? staff : staff2).post(`${door(ceremonyA)}/admit`, { code: inv.token, count }),
        ),
      );
      assert.ok(results.every((r) => r.status === 200));
      const admitted = await records(inv.id, ceremonyA, 'ADMITTED');
      const reported = results.reduce((s, r) => s + r.json.admittedNow, 0);
      assert.equal(admitted, reported, 'responses match the records');
      assert.equal(admitted, Math.floor(max / count) * count, `max ${max}, ${count} at a time`);
      assert.ok(admitted <= max);
    }
  });

  it('never exceeds the allowance while an organizer lowers it', async () => {
    for (let round = 0; round < 5; round++) {
      const inv = await invitation({ type: 'GROUP', maxAttendees: 6 });
      await Promise.all([
        staff.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 3 }),
        abebe.patch(`/weddings/${weddingA}/invitations/${inv.id}`, { maxAttendees: 2 }),
        staff2.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 3 }),
      ]);
      const row = await env.prisma.invitation.findUniqueOrThrow({ where: { id: inv.id } });
      const admitted = await records(inv.id, ceremonyA, 'ADMITTED');
      assert.ok(admitted <= row.maxAttendees, `round ${round}: ${admitted} > ${row.maxAttendees}`);
    }
  });

  it('treats a retried request (same requestId) as one admission', async () => {
    const inv = await invitation({ type: 'GROUP', maxAttendees: 6 });
    const body = { code: inv.token, count: 2, requestId: 'tap-0123456789abcdef' };
    const results = await Promise.all([1, 2, 3].map(() => staff.post(`${door(ceremonyA)}/admit`, body)));
    assert.ok(results.every((r) => r.json.outcome === 'ADMITTED'));
    assert.equal(results.filter((r) => r.json.replayed).length, 2);
    assert.equal(await records(inv.id, ceremonyA, 'ADMITTED'), 2);

    const next = await staff.post(`${door(ceremonyA)}/admit`, { ...body, requestId: 'tap-fedcba9876543210' });
    assert.equal(next.json.replayed, false);
    assert.equal(await records(inv.id, ceremonyA, 'ADMITTED'), 4);
  });
});

describe('manual search', () => {
  it('finds this wedding’s invitations by name, listed attendee or phone', async () => {
    const byName = await staff.get(`${door(ceremonyA)}/search?q=${encodeURIComponent('selam tes')}`);
    assert.equal(byName.status, 200, byName.text);
    assert.deepEqual(byName.json.data.map((r: { displayName: string }) => r.displayName), ['Selam Tesfaye']);
    assert.equal(byName.json.data[0].admitted, 1);
    assert.equal(byName.json.data[0].invitedToEvent, true);
    assert.equal(byName.json.data[0].phone, undefined, 'contact details are not returned');

    const bySeat = await staff.get(`${door(ceremonyA)}/search?q=Bina`);
    assert.ok(bySeat.json.data.some((r: { attendeeNames: string[] }) => r.attendeeNames.includes('Bina Tola')));

    const byPhone = await staff.get(`${door(ceremonyA)}/search?q=${encodeURIComponent('091 122 3344')}`);
    assert.deepEqual(byPhone.json.data.map((r: { displayName: string }) => r.displayName), ['Selam Tesfaye']);

    const other = await staff.get(`${door(ceremonyA)}/search?q=Henok`); // a guest of wedding B
    assert.deepEqual(other.json.data, []);
    assert.equal((await staff.get(`${door(ceremonyA)}/search?q=a`)).status, 400);
  });

  it('admits a search result by invitationId with the same rules', async () => {
    const inv = await invitation();
    const v = await staff.post(`${door(ceremonyA)}/verify`, { invitationId: inv.id });
    assert.equal(v.json.outcome, 'VALID');
    const a = await staff.post(`${door(ceremonyA)}/admit`, { invitationId: inv.id, count: 1 });
    assert.equal(a.json.outcome, 'ADMITTED');
    const b = await staff2.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 1 });
    assert.equal(b.json.outcome, 'ALREADY_CHECKED_IN');
    assert.equal((await staff.post(`${door(ceremonyA)}/verify`, { invitationId: invitationB })).status, 404);
  });
});

describe('figures and report', () => {
  it('reports live figures that match the records', async () => {
    const r = await staff.get(`${door(ceremonyA)}/status`);
    assert.equal(r.status, 200, r.text);
    const admitted = await env.prisma.checkInRecord.count({ where: { eventId: ceremonyA, result: 'ADMITTED' } });
    const invitations = await env.prisma.checkInRecord.groupBy({
      by: ['invitationId'],
      where: { eventId: ceremonyA, result: 'ADMITTED' },
    });
    assert.equal(r.json.admitted, admitted);
    assert.equal(r.json.invitationsCheckedIn, invitations.length);
    const published = await env.prisma.invitation.aggregate({
      where: { weddingId: weddingA, status: 'PUBLISHED' }, // the ceremony is open to all
      _sum: { maxAttendees: true },
      _count: true,
    });
    assert.equal(r.json.seats, published._sum.maxAttendees);
    assert.equal(r.json.invitations, published._count);

    const dash = await abebe.get(`/weddings/${weddingA}/dashboard`);
    const all = await env.prisma.checkInRecord.count({ where: { weddingId: weddingA, result: 'ADMITTED' } });
    assert.equal(dash.json.checkedIn, all);
  });

  it('gives organizers the attendance trail, staff only the figures', async () => {
    assert.equal((await staff.get(`${door(ceremonyA)}/report`)).status, 403);
    const r = await abebe.get(`${door(ceremonyA)}/report`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.records.length, await env.prisma.checkInRecord.count({ where: { eventId: ceremonyA } }));
    assert.ok(r.json.rejections.REJECTED_ALLOWANCE_EXCEEDED >= 1);
    const selamRow = r.json.records.find((x: { displayName: string; result: string }) =>
      x.displayName === 'Selam Tesfaye' && x.result === 'ADMITTED');
    assert.equal(selamRow.staffName, 'door1@wedlink.dev');
    assert.ok(!r.text.includes(selam.token));
  });
});

describe('access', () => {
  it('requires CHECKIN_SCAN on this wedding', async () => {
    const body = { code: selam.token, count: 1 };
    assert.equal((await photographer.post(`${door(ceremonyA)}/verify`, body)).status, 403);
    assert.equal((await photographer.get(`${door(ceremonyA)}/status`)).status, 403);
    assert.equal((await dawit.post(`${door(ceremonyA)}/admit`, body)).status, 403);
    assert.equal((await anonymous.post(`${door(ceremonyA)}/verify`, body)).status, 401);
    assert.equal((await staff.post(`${door(eventB, weddingB)}/verify`, { code: tokenB })).status, 403);
  });

  it('treats another wedding’s event as not found', async () => {
    const r = await staff.post(`${door(eventB)}/admit`, { code: tokenB, count: 1 });
    assert.equal(r.status, 404);
    assert.equal(await env.prisma.checkInRecord.count({ where: { eventId: eventB } }), 0);
  });

  it('closes check-in for archived or suspended weddings', async () => {
    const inv = await invitation();
    for (const status of ['ARCHIVED', 'SUSPENDED']) {
      await env.prisma.wedding.update({ where: { id: weddingA }, data: { status: status as never } });
      assert.equal((await staff.post(`${door(ceremonyA)}/admit`, { code: inv.token, count: 1 })).status, 409);
    }
    await env.prisma.wedding.update({ where: { id: weddingA }, data: { status: 'ACTIVE' } });
    assert.equal(await records(inv.id, ceremonyA), 0);
  });
});
