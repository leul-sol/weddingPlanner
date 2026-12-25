/**
 * Guest invitation page + RSVP + event time zones (slice 4, spec §5.5, §7):
 * the public page shows only safe fields of published invitations, the RSVP
 * count never exceeds the allowance (also under concurrent edits), the
 * deadline and wedding status close RSVP, the organizer summary matches the
 * records, and event times are read in the wedding's zone.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, Client, signIn, startTestEnvironment, type TestEnv } from './helpers.mts';

let env: TestEnv;
const abebe = new Client();
const dawit = new Client();
const guest = new Client(); // no session: what a guest's browser is
let weddingA = '';
let weddingB = '';
let ceremonyA = '';
let receptionA = '';
/** Seeded individual invitation (ceremony only). */
let selam = { id: '', token: '' };
/** Seeded group invitation for 3 (ceremony + reception). */
let dawitGroup = { id: '', token: '' };

const page = (token: string) => `/public/invitations/${encodeURIComponent(token)}`;
const rsvp = (token: string) => `/public/rsvp/${encodeURIComponent(token)}`;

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
  const inv = (displayName: string) =>
    env.prisma.invitation.findFirstOrThrow({
      where: { weddingId: weddingA, displayName },
      select: { id: true, token: true },
    });
  selam = await inv('Selam Tesfaye');
  dawitGroup = await inv('Dawit Bekele');
});

after(async () => {
  await env?.stop();
});

/** A new published invitation on wedding A; returns its id and token. */
async function publishedInvitation(
  firstName: string,
  body: Record<string, unknown> = {},
): Promise<{ id: string; token: string }> {
  const g = await abebe.post(`/weddings/${weddingA}/guests`, { firstName, lastName: 'Guest' });
  assert.equal(g.status, 201, g.text);
  const c = await abebe.post(`/weddings/${weddingA}/invitations`, { guestId: g.json.id, ...body });
  assert.equal(c.status, 201, c.text);
  const p = await abebe.post(`/weddings/${weddingA}/invitations/${c.json.id}/publish`);
  assert.equal(p.status, 200, p.text);
  const { token } = await env.prisma.invitation.findUniqueOrThrow({ where: { id: c.json.id } });
  return { id: c.json.id, token };
}

describe('guest invitation page', () => {
  it('shows a published invitation with only presentational fields', async () => {
    const r = await guest.get(page(selam.token));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.json.invitation.displayName, 'Selam Tesfaye');
    assert.equal(r.json.invitation.type, 'INDIVIDUAL');
    assert.equal(r.json.invitation.maxAttendees, 1);
    assert.equal(r.json.wedding.groomName, 'Abebe');
    assert.equal(r.json.wedding.timeZone, 'Africa/Addis_Ababa');
    assert.equal(r.json.rsvpWindow.open, true);

    // Nothing that identifies records, other guests or the token itself.
    const text = r.text;
    for (const secret of [selam.token, selam.id, weddingA, ceremonyA, '0911223344', 'selam@example.com']) {
      assert.ok(!text.includes(secret), `public page must not contain ${secret}`);
    }
    for (const key of ['id', 'token', 'weddingId', 'guestId', 'ownerId', 'status']) {
      assert.equal(r.json.invitation[key], undefined, `invitation.${key}`);
      assert.equal(r.json.wedding[key], undefined, `wedding.${key}`);
    }
  });

  it('lists the linked events plus open-to-all events, in order', async () => {
    const individual = await guest.get(page(selam.token));
    assert.deepEqual(
      individual.json.events.map((e: { name: string }) => e.name),
      ['Wedding Ceremony'],
    );
    const group = await guest.get(page(dawitGroup.token));
    assert.deepEqual(
      group.json.events.map((e: { name: string }) => e.name),
      ['Wedding Ceremony', 'Reception'],
    );

    // A new open-to-all event appears on every invitation at once.
    const created = await abebe.post(`/weddings/${weddingA}/events`, {
      name: 'Coffee ceremony',
      startsAt: '2026-12-21T10:00',
      openToAllGuests: true,
    });
    assert.equal(created.status, 201, created.text);
    const after = await guest.get(page(selam.token));
    assert.ok(after.json.events.some((e: { name: string }) => e.name === 'Coffee ceremony'));
    await abebe.delete(`/weddings/${weddingA}/events/${created.json.id}`);
  });

  it('reflects wedding detail changes on the published invitation', async () => {
    const r = await abebe.patch(`/weddings/${weddingA}`, { venueName: 'Skylight Hotel' });
    assert.equal(r.status, 200, r.text);
    const p = await guest.get(page(selam.token));
    assert.equal(p.json.wedding.venueName, 'Skylight Hotel');
  });

  it('gives the same 404 for unknown, malformed, draft, revoked and replaced links', async () => {
    const draftGuest = await abebe.post(`/weddings/${weddingA}/guests`, { firstName: 'Draft' });
    const draft = await abebe.post(`/weddings/${weddingA}/invitations`, { guestId: draftGuest.json.id });
    const draftToken = (await env.prisma.invitation.findUniqueOrThrow({ where: { id: draft.json.id } })).token;

    const revoked = await publishedInvitation('Revoked');
    await abebe.post(`/weddings/${weddingA}/invitations/${revoked.id}/revoke`);

    const replaced = await publishedInvitation('Replaced');
    await abebe.post(`/weddings/${weddingA}/invitations/${replaced.id}/regenerate-token`);

    const bodies = new Set<string>();
    for (const token of [
      'A'.repeat(43),
      'short',
      "x'; DROP TABLE \"Invitation\"; --",
      draftToken,
      revoked.token,
      replaced.token,
    ]) {
      const r = await guest.get(page(token));
      assert.equal(r.status, 404, `page ${token}`);
      bodies.add(r.text);
      const s = await guest.post(rsvp(token), { status: 'DECLINED' });
      assert.equal(s.status, 404, `rsvp ${token}`);
      bodies.add(s.text);
    }
    assert.equal(bodies.size, 1, 'every failure looks the same');

    // The new link of the replaced invitation works.
    const fresh = (await env.prisma.invitation.findUniqueOrThrow({ where: { id: replaced.id } })).token;
    assert.equal((await guest.get(page(fresh))).status, 200);
  });

  it('gives the guest the same QR code the organizer sees, uncached', async () => {
    const svg = await guest.download(`${page(selam.token)}/qr.svg`);
    assert.equal(svg.status, 200);
    assert.match(svg.headers.get('content-type') ?? '', /image\/svg\+xml/);
    assert.equal(svg.headers.get('cache-control'), 'no-store');
    const organizers = await abebe.download(`/weddings/${weddingA}/invitations/${selam.id}/qr.svg`);
    assert.equal(svg.body.toString(), organizers.body.toString(), 'same content: the public link only');

    const png = await guest.download(`${page(selam.token)}/qr.png?size=1024&download=1`);
    assert.equal(png.status, 200);
    assert.equal(png.headers.get('content-type'), 'image/png');
    assert.match(png.headers.get('content-disposition') ?? '', /^attachment;/);
    assert.deepEqual([...png.body.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  });

  it('gives no QR code for draft, revoked or unknown links', async () => {
    const revoked = await publishedInvitation('QrRevoked');
    await abebe.post(`/weddings/${weddingA}/invitations/${revoked.id}/revoke`);
    const draftGuest = await abebe.post(`/weddings/${weddingA}/guests`, { firstName: 'QrDraft' });
    const draft = await abebe.post(`/weddings/${weddingA}/invitations`, { guestId: draftGuest.json.id });
    const draftToken = (await env.prisma.invitation.findUniqueOrThrow({ where: { id: draft.json.id } })).token;
    for (const token of [revoked.token, draftToken, 'C'.repeat(43), 'bad']) {
      assert.equal((await guest.download(`${page(token)}/qr.svg`)).status, 404, token);
      assert.equal((await guest.download(`${page(token)}/qr.png`)).status, 404, token);
    }
  });

  it('hides invitations of archived or suspended weddings', async () => {
    for (const status of ['ARCHIVED', 'SUSPENDED']) {
      await env.prisma.wedding.update({ where: { id: weddingA }, data: { status: status as never } });
      assert.equal((await guest.get(page(selam.token))).status, 404, status);
      assert.equal((await guest.post(rsvp(selam.token), { status: 'DECLINED' })).status, 404, status);
    }
    await env.prisma.wedding.update({ where: { id: weddingA }, data: { status: 'ACTIVE' } });
  });
});

describe('RSVP allowance', () => {
  it('confirms one person on an individual invitation and refuses more', async () => {
    const tooMany = await guest.post(rsvp(selam.token), { status: 'CONFIRMED', confirmedCount: 2 });
    assert.equal(tooMany.status, 400, tooMany.text);

    const ok = await guest.post(rsvp(selam.token), {
      status: 'CONFIRMED',
      confirmedCount: 1,
      dietaryNotes: '  Vegetarian  ',
    });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.rsvp.status, 'CONFIRMED');
    assert.equal(ok.json.rsvp.confirmedCount, 1);
    assert.equal(ok.json.rsvp.dietaryNotes, 'Vegetarian');

    const stored = await env.prisma.rSVPResponse.findUniqueOrThrow({ where: { invitationId: selam.id } });
    assert.equal(stored.confirmedCount, 1);
    assert.ok(stored.respondedAt);
  });

  it('accepts up to the group allowance and refuses anything above it', async () => {
    for (const confirmedCount of [4, 100, 101, -1, 0, 1.5, '2']) {
      const r = await guest.post(rsvp(dawitGroup.token), { status: 'CONFIRMED', confirmedCount });
      assert.equal(r.status, 400, `count ${confirmedCount}: ${r.text}`);
    }
    const missing = await guest.post(rsvp(dawitGroup.token), { status: 'CONFIRMED' });
    assert.equal(missing.status, 400);

    const ok = await guest.post(rsvp(dawitGroup.token), { status: 'CONFIRMED', confirmedCount: 3 });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.rsvp.confirmedCount, 3);
  });

  it('ignores no client-supplied allowance: extra fields are rejected', async () => {
    const r = await guest.post(rsvp(selam.token), {
      status: 'CONFIRMED',
      confirmedCount: 5,
      maxAttendees: 10,
    });
    assert.equal(r.status, 400);
    const inv = await env.prisma.invitation.findUniqueOrThrow({ where: { id: selam.id } });
    assert.equal(inv.maxAttendees, 1);
  });

  it('declines with a count of zero and lets the guest change their answer', async () => {
    const bad = await guest.post(rsvp(dawitGroup.token), { status: 'DECLINED', confirmedCount: 2 });
    assert.equal(bad.status, 400);

    const declined = await guest.post(rsvp(dawitGroup.token), { status: 'DECLINED' });
    assert.equal(declined.status, 200, declined.text);
    assert.equal(declined.json.rsvp.status, 'DECLINED');
    assert.equal(declined.json.rsvp.confirmedCount, 0);

    const back = await guest.post(rsvp(dawitGroup.token), { status: 'CONFIRMED', confirmedCount: 2 });
    assert.equal(back.status, 200);
    assert.equal(back.json.rsvp.confirmedCount, 2);
    assert.equal(
      await env.prisma.rSVPResponse.count({ where: { invitationId: dawitGroup.id } }),
      1,
      'one response per invitation',
    );
  });

  it('refuses unknown answers', async () => {
    for (const status of ['PENDING', 'CANCELLED', 'MAYBE', undefined]) {
      const r = await guest.post(rsvp(selam.token), { status, confirmedCount: 1 });
      assert.equal(r.status, 400, String(status));
    }
  });

  it('keeps the allowance after the organizer lowers it, and blocks lowering below confirmed', async () => {
    const lower = await abebe.patch(`/weddings/${weddingA}/invitations/${dawitGroup.id}`, { maxAttendees: 1 });
    assert.equal(lower.status, 409, 'cannot drop below the 2 already confirmed');
    const ok = await abebe.patch(`/weddings/${weddingA}/invitations/${dawitGroup.id}`, { maxAttendees: 2 });
    assert.equal(ok.status, 200, ok.text);
    const r = await guest.post(rsvp(dawitGroup.token), { status: 'CONFIRMED', confirmedCount: 3 });
    assert.equal(r.status, 400);
  });

  it('never exceeds the allowance when RSVPs and allowance edits race', async () => {
    const inv = await publishedInvitation('Racer', { type: 'GROUP', maxAttendees: 6 });
    for (let round = 0; round < 8; round++) {
      await env.prisma.rSVPResponse.deleteMany({ where: { invitationId: inv.id } });
      await env.prisma.invitation.update({ where: { id: inv.id }, data: { maxAttendees: 6 } });
      await Promise.all([
        guest.post(rsvp(inv.token), { status: 'CONFIRMED', confirmedCount: 6 }),
        abebe.patch(`/weddings/${weddingA}/invitations/${inv.id}`, { maxAttendees: 2 }),
        guest.post(rsvp(inv.token), { status: 'CONFIRMED', confirmedCount: 5 }),
      ]);
      const row = await env.prisma.invitation.findUniqueOrThrow({
        where: { id: inv.id },
        include: { rsvp: true },
      });
      assert.ok(
        (row.rsvp?.confirmedCount ?? 0) <= row.maxAttendees,
        `round ${round}: ${row.rsvp?.confirmedCount} confirmed > ${row.maxAttendees} allowed`,
      );
    }
  });

  it('audits RSVPs without the token', async () => {
    const logs = await env.prisma.auditLog.findMany({
      where: { weddingId: weddingA, action: { in: ['RSVP_SUBMITTED', 'RSVP_UPDATED'] } },
    });
    assert.ok(logs.some((l) => l.target === selam.id && l.action === 'RSVP_SUBMITTED'));
    assert.ok(logs.some((l) => l.target === dawitGroup.id && l.action === 'RSVP_UPDATED'));
    for (const l of logs) {
      assert.equal(l.actorUserId, null);
      assert.ok(!JSON.stringify(l).includes(selam.token));
      assert.ok(!JSON.stringify(l).includes(dawitGroup.token));
    }
  });
});

describe('RSVP window', () => {
  it('closes at the deadline (read in the wedding time zone) and reopens when removed', async () => {
    const past = await abebe.patch(`/weddings/${weddingA}`, { rsvpDeadline: '2020-01-01T18:00' });
    assert.equal(past.status, 200, past.text);
    const stored = await env.prisma.wedding.findUniqueOrThrow({ where: { id: weddingA } });
    assert.equal(stored.rsvpDeadline?.toISOString(), '2020-01-01T15:00:00.000Z', '18:00 in Addis Ababa');

    const p = await guest.get(page(selam.token));
    assert.equal(p.json.rsvpWindow.open, false);
    assert.equal(p.json.rsvpWindow.closedReason, 'DEADLINE_PASSED');
    const r = await guest.post(rsvp(selam.token), { status: 'DECLINED' });
    assert.equal(r.status, 409, r.text);

    const future = await abebe.patch(`/weddings/${weddingA}`, { rsvpDeadline: '2099-01-01T00:00:00Z' });
    assert.equal(future.status, 200);
    assert.equal((await guest.post(rsvp(selam.token), { status: 'CONFIRMED', confirmedCount: 1 })).status, 200);

    const cleared = await abebe.patch(`/weddings/${weddingA}`, { rsvpDeadline: null });
    assert.equal(cleared.status, 200, cleared.text);
    assert.equal(cleared.json.rsvpDeadline, null);
  });

  it('closes once the wedding is marked completed, but the page still opens', async () => {
    await abebe.patch(`/weddings/${weddingA}/status`, { status: 'COMPLETED' });
    const p = await guest.get(page(selam.token));
    assert.equal(p.status, 200);
    assert.equal(p.json.rsvpWindow.closedReason, 'WEDDING_ENDED');
    assert.equal((await guest.post(rsvp(selam.token), { status: 'DECLINED' })).status, 409);
    await abebe.patch(`/weddings/${weddingA}/status`, { status: 'ACTIVE' });
  });
});

describe('RSVP summary', () => {
  it('matches the records for published invitations', async () => {
    const r = await abebe.get(`/weddings/${weddingA}/rsvp/summary`);
    assert.equal(r.status, 200, r.text);

    const published = await env.prisma.invitation.findMany({
      where: { weddingId: weddingA, status: 'PUBLISHED' },
      include: { rsvp: true },
    });
    const confirmed = published.filter((i) => i.rsvp?.status === 'CONFIRMED');
    const declined = published.filter((i) => i.rsvp?.status === 'DECLINED');
    assert.deepEqual(r.json.invitations, {
      published: published.length,
      confirmed: confirmed.length,
      declined: declined.length,
      pending: published.length - confirmed.length - declined.length,
    });
    assert.deepEqual(r.json.people, {
      invited: published.reduce((s, i) => s + i.maxAttendees, 0),
      confirmed: confirmed.reduce((s, i) => s + (i.rsvp?.confirmedCount ?? 0), 0),
    });
    assert.equal(r.json.window.timeZone, 'Africa/Addis_Ababa');

    const dash = await abebe.get(`/weddings/${weddingA}/dashboard`);
    assert.deepEqual(dash.json.rsvp, {
      confirmed: confirmed.length,
      declined: declined.length,
      pending: published.length - confirmed.length - declined.length,
    });
  });

  it('shows the answer to organizers on the invitation', async () => {
    const r = await abebe.get(`/weddings/${weddingA}/invitations/${selam.id}`);
    assert.equal(r.json.rsvp.status, 'CONFIRMED');
    assert.equal(r.json.rsvp.confirmedCount, 1);
  });

  it('is limited to members with RSVP_VIEW of that wedding', async () => {
    assert.equal((await dawit.get(`/weddings/${weddingA}/rsvp/summary`)).status, 403);
    assert.equal((await guest.get(`/weddings/${weddingA}/rsvp/summary`)).status, 401);
    assert.equal((await dawit.get(`/weddings/${weddingB}/rsvp/summary`)).status, 200);
  });
});

describe('event time zones', () => {
  it('reads times without an offset in the wedding zone, and exact instants as given', async () => {
    const local = await abebe.post(`/weddings/${weddingA}/events`, {
      name: 'Henna',
      startsAt: '2027-01-15T16:00',
      endsAt: '2027-01-15T23:30',
    });
    assert.equal(local.status, 201, local.text);
    assert.equal(local.json.startsAt, '2027-01-15T13:00:00.000Z');
    assert.equal(local.json.endsAt, '2027-01-15T20:30:00.000Z');

    const exact = await abebe.patch(`/weddings/${weddingA}/events/${local.json.id}`, {
      startsAt: '2027-01-15T12:00:00Z',
    });
    assert.equal(exact.json.startsAt, '2027-01-15T12:00:00.000Z');

    const invalid = await abebe.post(`/weddings/${weddingA}/events`, {
      name: 'Nope',
      startsAt: '2027-02-30T10:00',
    });
    assert.equal(invalid.status, 400);
  });

  it('uses each wedding’s own zone, including daylight saving time', async () => {
    const w = await abebe.post('/weddings', {
      title: 'New York wedding',
      groomName: 'Sam',
      brideName: 'Liya',
      date: '2027-07-04',
      timeZone: 'America/New_York',
    });
    assert.equal(w.status, 201, w.text);
    const summer = await abebe.post(`/weddings/${w.json.id}/events`, {
      name: 'Summer',
      startsAt: '2027-07-04T17:00',
    });
    assert.equal(summer.json.startsAt, '2027-07-04T21:00:00.000Z', 'EDT is UTC-4');
    const winter = await abebe.post(`/weddings/${w.json.id}/events`, {
      name: 'Winter',
      startsAt: '2027-12-04T17:00',
    });
    assert.equal(winter.json.startsAt, '2027-12-04T22:00:00.000Z', 'EST is UTC-5');
  });

  it('rejects unknown time zones', async () => {
    for (const timeZone of ['Mars/Olympus', 'GMT+3 ', '', 'x'.repeat(100)]) {
      const r = await abebe.patch(`/weddings/${weddingA}`, { timeZone });
      assert.equal(r.status, 400, JSON.stringify(timeZone));
    }
    const ok = await abebe.patch(`/weddings/${weddingA}`, { timeZone: 'Europe/London' });
    assert.equal(ok.status, 200, ok.text);
    await abebe.patch(`/weddings/${weddingA}`, { timeZone: 'Africa/Addis_Ababa' });
  });

  it('seeds event times in the wedding zone, whatever the machine zone', async () => {
    const ceremony = await env.prisma.weddingEvent.findUniqueOrThrow({ where: { id: ceremonyA } });
    const reception = await env.prisma.weddingEvent.findUniqueOrThrow({ where: { id: receptionA } });
    assert.equal(ceremony.startsAt.toISOString(), '2026-12-20T13:00:00.000Z', '16:00 in Addis Ababa');
    assert.equal(reception.startsAt.toISOString(), '2026-12-20T16:00:00.000Z', '19:00 in Addis Ababa');
  });
});
