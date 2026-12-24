/**
 * Invitations + QR codes (slice 3, spec §5.4, §5.5, §8.1): tokens, the
 * DRAFT -> PUBLISHED -> REVOKED flow, allowances, event links, bulk create,
 * sharing, QR content, permissions, wedding isolation and dashboard counts.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { decodeQR } from 'qr/decode.js';
import {
  ACCOUNTS,
  Client,
  ORIGIN,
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
let receptionA = '';
let ceremonyA = '';
let eventB = '';
let guestB = '';
let invitationB = '';

const STAFF = { email: 'staff-invites@wedlink.dev', password: 'password123', name: 'Door Staff' };
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

before(async () => {
  env = await startTestEnvironment();
  await signIn(env, abebe, ACCOUNTS.abebe.email, ACCOUNTS.abebe.password);
  await signIn(env, dawit, ACCOUNTS.dawit.email, ACCOUNTS.dawit.password);
  await signIn(env, organizer, ACCOUNTS.organizer.email, ACCOUNTS.organizer.password);
  weddingA = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Abebe' } })).id;
  weddingB = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Dawit' } })).id;
  receptionA = (
    await env.prisma.weddingEvent.findFirstOrThrow({ where: { weddingId: weddingA, name: 'Reception' } })
  ).id;
  ceremonyA = (
    await env.prisma.weddingEvent.findFirstOrThrow({
      where: { weddingId: weddingA, name: 'Wedding Ceremony' },
    })
  ).id;
  eventB = (await env.prisma.weddingEvent.findFirstOrThrow({ where: { weddingId: weddingB } })).id;
  const invB = await env.prisma.invitation.findFirstOrThrow({ where: { weddingId: weddingB } });
  invitationB = invB.id;
  guestB = invB.guestId;

  // Entrance staff on wedding A: a member without any INVITES_* permission.
  await env.prisma.rateLimit.deleteMany();
  const signUp = await new Client().post('/auth/sign-up/email', STAFF);
  assert.equal(signUp.status, 200, signUp.text);
  const user = await env.prisma.user.findUniqueOrThrow({ where: { email: STAFF.email } });
  await env.prisma.weddingMembership.create({
    data: { userId: user.id, weddingId: weddingA, role: 'ENTRANCE_STAFF', permissions: ['CHECKIN_SCAN', 'GUESTS_VIEW'] },
  });
  await signIn(env, staff, STAFF.email, STAFF.password);
});

after(async () => {
  await env?.stop();
});

const inv = (w: string) => `/weddings/${w}/invitations`;

/** A new guest of wedding A without an invitation. */
async function newGuest(firstName: string, lastName = 'Test'): Promise<string> {
  const r = await abebe.post(`/weddings/${weddingA}/guests`, { firstName, lastName });
  assert.equal(r.status, 201, r.text);
  return r.json.id;
}

async function tokenOf(id: string): Promise<string> {
  return (await env.prisma.invitation.findUniqueOrThrow({ where: { id } })).token;
}

describe('tokens', () => {
  it('creates a draft with an opaque random token and returns only the public URL', async () => {
    const guestId = await newGuest('Tigist', 'Alemayehu');
    const r = await abebe.post(inv(weddingA), { guestId });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.status, 'DRAFT');
    assert.equal(r.json.type, 'INDIVIDUAL');
    assert.equal(r.json.maxAttendees, 1);
    assert.equal(r.json.displayName, 'Tigist Alemayehu');
    assert.equal(r.json.token, undefined, 'the raw token is never a response field');
    assert.equal(r.json.share, null, 'drafts cannot be shared');

    const token = await tokenOf(r.json.id);
    assert.match(token, TOKEN_RE);
    assert.equal(r.json.publicUrl, `${ORIGIN}/i/${token}`);
    for (const part of ['tigist', 'alemayehu', guestId.toLowerCase(), weddingA.toLowerCase()]) {
      assert.ok(!token.toLowerCase().includes(part), `token must not contain ${part}`);
    }
  });

  it('gives every invitation a different token with random-looking bits', async () => {
    const guestIds: string[] = [];
    for (let i = 0; i < 20; i++) guestIds.push(await newGuest(`Bulk${i}`));
    const r = await abebe.post(`${inv(weddingA)}/bulk`, { guestIds });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.created, 20);

    const all = (await env.prisma.invitation.findMany({ select: { token: true } })).map((t) => t.token);
    assert.equal(new Set(all).size, all.length, 'tokens are unique across all weddings');

    const bulk = await env.prisma.invitation.findMany({
      where: { guestId: { in: guestIds } },
      select: { token: true },
    });
    let ones = 0;
    let bits = 0;
    for (const { token } of bulk) {
      assert.match(token, TOKEN_RE);
      const bytes = Buffer.from(token, 'base64url');
      assert.equal(bytes.length, 32);
      for (const b of bytes) {
        for (let k = 0; k < 8; k++) ones += (b >> k) & 1;
        bits += 8;
      }
    }
    // 5120 fair coin flips: the share of ones is within 0.45..0.55 with
    // overwhelming probability; a patterned token would fall outside.
    const ratio = ones / bits;
    assert.ok(ratio > 0.45 && ratio < 0.55, `bit ratio ${ratio}`);
  });

  it('regenerating replaces the token at once; the old one no longer exists', async () => {
    const guestId = await newGuest('Rotate');
    const created = await abebe.post(inv(weddingA), { guestId });
    await abebe.post(`${inv(weddingA)}/${created.json.id}/publish`);
    const old = await tokenOf(created.json.id);

    const r = await abebe.post(`${inv(weddingA)}/${created.json.id}/regenerate-token`);
    assert.equal(r.status, 200, r.text);
    const fresh = await tokenOf(created.json.id);
    assert.notEqual(fresh, old);
    assert.match(fresh, TOKEN_RE);
    assert.equal(r.json.publicUrl, `${ORIGIN}/i/${fresh}`);
    assert.equal(r.json.status, 'PUBLISHED', 'regenerating keeps the status');
    assert.equal(await env.prisma.invitation.count({ where: { token: old } }), 0);

    const qr = await abebe.download(`${inv(weddingA)}/${created.json.id}/qr.png`);
    assert.equal(decodePng(qr.body), `${ORIGIN}/i/${fresh}`, 'the QR follows the new token');

    const audit = await env.prisma.auditLog.findFirstOrThrow({
      where: { action: 'INVITATION_TOKEN_REGENERATED', target: created.json.id },
    });
    assert.ok(!JSON.stringify(audit).includes(old) && !JSON.stringify(audit).includes(fresh));
  });
});

describe('status flow', () => {
  let id = '';

  before(async () => {
    const guestId = await newGuest('Flow');
    id = (await abebe.post(inv(weddingA), { guestId })).json.id;
  });

  it('publishes, unpublishes and publishes again', async () => {
    let r = await abebe.post(`${inv(weddingA)}/${id}/publish`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.status, 'PUBLISHED');
    assert.ok(r.json.publishedAt);

    r = await abebe.post(`${inv(weddingA)}/${id}/publish`);
    assert.equal(r.status, 200, 'publishing twice is harmless');

    r = await abebe.post(`${inv(weddingA)}/${id}/unpublish`);
    assert.equal(r.status, 200);
    assert.equal(r.json.status, 'DRAFT');
    assert.equal(r.json.publishedAt, null);

    r = await abebe.post(`${inv(weddingA)}/${id}/publish`);
    assert.equal(r.json.status, 'PUBLISHED');
  });

  it('revoked invitations stay revoked', async () => {
    const r = await abebe.post(`${inv(weddingA)}/${id}/revoke`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.status, 'REVOKED');
    assert.ok(r.json.revokedAt);
    assert.equal(r.json.publicUrl, null, 'no link is offered for a revoked invitation');
    const token = await tokenOf(id);

    assert.equal((await abebe.post(`${inv(weddingA)}/${id}/publish`)).status, 409);
    assert.equal((await abebe.post(`${inv(weddingA)}/${id}/unpublish`)).status, 409);
    assert.equal((await abebe.patch(`${inv(weddingA)}/${id}`, { displayName: 'Back' })).status, 409);
    assert.equal((await abebe.post(`${inv(weddingA)}/${id}/regenerate-token`)).status, 409);
    assert.equal((await abebe.post(`${inv(weddingA)}/${id}/share`, { channel: 'LINK' })).status, 409);
    assert.equal((await abebe.download(`${inv(weddingA)}/${id}/qr.png`)).status, 409);

    const again = await abebe.post(`${inv(weddingA)}/${id}/revoke`);
    assert.equal(again.status, 200);
    const stored = await env.prisma.invitation.findUniqueOrThrow({ where: { id } });
    assert.equal(stored.status, 'REVOKED');
    assert.equal(stored.token, token);
    assert.equal(stored.displayName, 'Flow Test');
  });

  it('refuses a second invitation for the same guest', async () => {
    const stored = await env.prisma.invitation.findUniqueOrThrow({ where: { id } });
    const r = await abebe.post(inv(weddingA), { guestId: stored.guestId });
    assert.equal(r.status, 409);
  });
});

describe('allowance rules', () => {
  it('rejects maxAttendees below 1 or above the limit', async () => {
    const guestId = await newGuest('Zero');
    for (const maxAttendees of [0, -1, 101, 2.5]) {
      const r = await abebe.post(inv(weddingA), { guestId, type: 'GROUP', maxAttendees });
      assert.equal(r.status, 400, String(maxAttendees));
    }
    assert.equal(await env.prisma.invitation.count({ where: { guestId } }), 0);
  });

  it('rejects more named attendees than the allowance', async () => {
    const guestId = await newGuest('Crowd');
    const r = await abebe.post(inv(weddingA), {
      guestId,
      type: 'GROUP',
      maxAttendees: 2,
      attendeeNames: ['Abel', 'Bethlehem', 'Chala'],
    });
    assert.equal(r.status, 400);
    assert.equal(await env.prisma.invitation.count({ where: { guestId } }), 0);
  });

  it('an individual invitation admits exactly one person', async () => {
    const guestId = await newGuest('Solo');
    assert.equal((await abebe.post(inv(weddingA), { guestId, maxAttendees: 3 })).status, 400);
    assert.equal((await abebe.post(inv(weddingA), { guestId, attendeeNames: ['Solo'] })).status, 400);
  });

  it('creates and edits a group invitation within the rules', async () => {
    const guestId = await newGuest('Family', 'Bekele');
    const r = await abebe.post(inv(weddingA), {
      guestId,
      type: 'GROUP',
      displayName: 'The Bekele family',
      maxAttendees: 3,
      attendeeNames: [' Abel ', 'Bethlehem', ''],
      mainGuestMustAttend: true,
      allowDoorAddons: true,
      eventIds: [receptionA],
    });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.type, 'GROUP');
    assert.equal(r.json.displayName, 'The Bekele family');
    assert.equal(r.json.maxAttendees, 3);
    assert.deepEqual(r.json.attendeeNames, ['Abel', 'Bethlehem']);
    assert.equal(r.json.mainGuestMustAttend, true);
    assert.equal(r.json.allowDoorAddons, true);
    assert.deepEqual(r.json.eventIds, [receptionA]);
    const id = r.json.id;

    // Lowering the allowance below the named attendees is refused...
    assert.equal((await abebe.patch(`${inv(weddingA)}/${id}`, { maxAttendees: 1 })).status, 400);
    // ...as is naming more people than it admits.
    assert.equal(
      (await abebe.patch(`${inv(weddingA)}/${id}`, { attendeeNames: ['A', 'B', 'C', 'D'] })).status,
      400,
    );
    const unchanged = await env.prisma.invitation.findUniqueOrThrow({
      where: { id },
      include: { attendees: true },
    });
    assert.equal(unchanged.maxAttendees, 3);
    assert.equal(unchanged.attendees.length, 2);

    const ok = await abebe.patch(`${inv(weddingA)}/${id}`, {
      maxAttendees: 4,
      attendeeNames: ['Abel', 'Bethlehem', 'Chala'],
    });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.maxAttendees, 4);
    assert.deepEqual(ok.json.attendeeNames, ['Abel', 'Bethlehem', 'Chala']);
    assert.equal(ok.json.mainGuestMustAttend, true, 'untouched settings keep their value');

    // Switching to individual resets the group settings.
    const solo = await abebe.patch(`${inv(weddingA)}/${id}`, { type: 'INDIVIDUAL' });
    assert.equal(solo.status, 200, solo.text);
    assert.equal(solo.json.maxAttendees, 1);
    assert.deepEqual(solo.json.attendeeNames, []);
    assert.equal(solo.json.allowDoorAddons, false);
  });

  it('cannot lower the allowance below people already checked in', async () => {
    const guestId = await newGuest('Arrived');
    const created = await abebe.post(inv(weddingA), {
      guestId,
      type: 'GROUP',
      maxAttendees: 3,
      eventIds: [receptionA],
    });
    const owner = await env.prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.abebe.email } });
    await env.prisma.checkInRecord.createMany({
      data: [1, 2].map(() => ({
        weddingId: weddingA,
        eventId: receptionA,
        invitationId: created.json.id,
        staffUserId: owner.id,
        result: 'ADMITTED' as const,
      })),
    });
    const r = await abebe.patch(`${inv(weddingA)}/${created.json.id}`, { maxAttendees: 1 });
    assert.equal(r.status, 409);
    const ok = await abebe.patch(`${inv(weddingA)}/${created.json.id}`, { maxAttendees: 2 });
    assert.equal(ok.status, 200, ok.text);
  });
});

describe('events', () => {
  it("refuses another wedding's event on create, update and bulk", async () => {
    const guestId = await newGuest('Events');
    const before = await env.prisma.invitation.count();

    assert.equal((await abebe.post(inv(weddingA), { guestId, eventIds: [eventB] })).status, 404);
    assert.equal(
      (await abebe.post(inv(weddingA), { guestId, eventIds: [receptionA, eventB] })).status,
      404,
    );
    assert.equal((await abebe.post(inv(weddingA), { guestId, eventIds: ['nope'] })).status, 404);
    assert.equal(
      (await abebe.post(`${inv(weddingA)}/bulk`, { guestIds: [guestId], eventIds: [eventB] })).status,
      404,
    );
    assert.equal(await env.prisma.invitation.count(), before, 'nothing was created');

    const created = await abebe.post(inv(weddingA), { guestId, eventIds: [receptionA] });
    assert.equal(created.status, 201, created.text);
    const r = await abebe.patch(`${inv(weddingA)}/${created.json.id}`, { eventIds: [eventB] });
    assert.equal(r.status, 404);
    const links = await env.prisma.invitationEvent.findMany({ where: { invitationId: created.json.id } });
    assert.deepEqual(links.map((l) => l.eventId), [receptionA], 'links unchanged');
    assert.equal(await env.prisma.invitationEvent.count({ where: { eventId: eventB, invitation: { weddingId: weddingA } } }), 0);

    const replaced = await abebe.patch(`${inv(weddingA)}/${created.json.id}`, { eventIds: [ceremonyA] });
    assert.equal(replaced.status, 200);
    assert.deepEqual(replaced.json.eventIds, [ceremonyA]);
    const cleared = await abebe.patch(`${inv(weddingA)}/${created.json.id}`, { eventIds: [] });
    assert.deepEqual(cleared.json.eventIds, []);
  });
});

describe('bulk create', () => {
  it('skips guests who already have an invitation', async () => {
    const fresh = await newGuest('BulkFresh');
    const invited = (await env.prisma.invitation.findFirstOrThrow({ where: { weddingId: weddingA } })).guestId;
    const r = await abebe.post(`${inv(weddingA)}/bulk`, {
      guestIds: [fresh, invited],
      type: 'GROUP',
      maxAttendees: 2,
      eventIds: [receptionA],
    });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.created, 1);
    assert.equal(r.json.skipped, 1);
    const created = await env.prisma.invitation.findUniqueOrThrow({
      where: { guestId: fresh },
      include: { events: true },
    });
    assert.equal(created.status, 'DRAFT');
    assert.equal(created.type, 'GROUP');
    assert.equal(created.maxAttendees, 2);
    assert.deepEqual(created.events.map((e) => e.eventId), [receptionA]);
  });

  it('validates the request', async () => {
    assert.equal((await abebe.post(`${inv(weddingA)}/bulk`, { guestIds: [] })).status, 400);
    const g = await newGuest('Dup');
    assert.equal((await abebe.post(`${inv(weddingA)}/bulk`, { guestIds: [g, g] })).status, 400);
  });
});

describe('sharing', () => {
  it('records a share on published invitations without claiming delivery', async () => {
    const guestId = await newGuest('Share');
    await abebe.patch(`/weddings/${weddingA}/guests/${guestId}`, { phone: '+251911000111' });
    const id = (await abebe.post(inv(weddingA), { guestId })).json.id;

    assert.equal((await abebe.post(`${inv(weddingA)}/${id}/share`, { channel: 'LINK' })).status, 409);
    await abebe.post(`${inv(weddingA)}/${id}/publish`);

    const r = await abebe.post(`${inv(weddingA)}/${id}/share`, { channel: 'WHATSAPP' });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.status, 'PUBLISHED');
    assert.equal(r.json.shareCount, 1);
    assert.ok(r.json.lastSharedAt);
    const token = await tokenOf(id);
    const url = `${ORIGIN}/i/${token}`;
    assert.equal(r.json.share.link, url);
    assert.ok(r.json.share.whatsapp.startsWith('https://wa.me/251911000111?text='));
    assert.ok(decodeURIComponent(r.json.share.whatsapp).includes(url));
    assert.ok(r.json.share.telegram.startsWith(`https://t.me/share/url?url=${encodeURIComponent(url)}`));

    await abebe.post(`${inv(weddingA)}/${id}/share`, { channel: 'TELEGRAM' });
    const notes = await env.prisma.notification.findMany({
      where: { weddingId: weddingA, type: 'INVITATION_LINK_SHARED' },
    });
    const mine = notes.filter((n) => (n.payload as { invitationId?: string }).invitationId === id);
    assert.deepEqual(mine.map((n) => n.channel).sort(), ['TELEGRAM', 'WHATSAPP']);
    assert.ok(mine.every((n) => n.deliveryStatus === 'NOT_TRACKED'));
    assert.ok(mine.every((n) => !JSON.stringify(n).includes(token)), 'no token in the log');
    assert.equal(await env.prisma.notification.count({ where: { deliveryStatus: 'SENT' } }), 0);
    assert.equal((await env.prisma.invitation.findUniqueOrThrow({ where: { id } })).shareCount, 2);

    assert.equal((await abebe.post(`${inv(weddingA)}/${id}/share`, { channel: 'EMAIL' })).status, 400);
  });
});

describe('QR codes', () => {
  let id = '';
  let url = '';

  before(async () => {
    const guestId = await newGuest('Qr');
    id = (await abebe.post(inv(weddingA), { guestId })).json.id;
    url = `${ORIGIN}/i/${await tokenOf(id)}`;
  });

  it('PNG contains only the public URL and is never cached', async () => {
    const r = await abebe.download(`${inv(weddingA)}/${id}/qr.png`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.match(r.headers.get('content-disposition') ?? '', /^inline; filename="invitation-qr-test\.png"$/);
    assert.equal(decodePng(r.body), url);

    const big = await abebe.download(`${inv(weddingA)}/${id}/qr.png?size=1024&download=1`);
    assert.equal(big.status, 200);
    assert.match(big.headers.get('content-disposition') ?? '', /^attachment;/);
    const width = big.body.readUInt32BE(16);
    assert.ok(width > 900 && width <= 1024, `width ${width}`);
    assert.equal(decodePng(big.body), url);

    assert.equal((await abebe.download(`${inv(weddingA)}/${id}/qr.png?size=10`)).status, 400);
  });

  it('SVG encodes the same URL and holds no text', async () => {
    const r = await abebe.download(`${inv(weddingA)}/${id}/qr.svg`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /^image\/svg\+xml/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const svg = r.body.toString('utf8');
    assert.ok(!/<text|<script|<image|href=/i.test(svg));
    assert.ok(!svg.includes(await tokenOf(id)));
    assert.equal(decodeSvg(svg), url);
  });

  it('drafts have a QR for preview; unknown ids are 404', async () => {
    assert.equal((await env.prisma.invitation.findUniqueOrThrow({ where: { id } })).status, 'DRAFT');
    assert.equal((await abebe.download(`${inv(weddingA)}/does-not-exist/qr.png`)).status, 404);
  });
});

describe('permissions', () => {
  it('a role without INVITES_REVOKE cannot revoke or regenerate', async () => {
    const guestId = await newGuest('Organized');
    const created = await organizer.post(inv(weddingA), { guestId });
    assert.equal(created.status, 201, 'organizer has INVITES_MANAGE');
    const id = created.json.id;
    assert.equal((await organizer.post(`${inv(weddingA)}/${id}/publish`)).status, 200);
    assert.equal((await organizer.post(`${inv(weddingA)}/${id}/share`, { channel: 'LINK' })).status, 200);
    const token = await tokenOf(id);

    assert.equal((await organizer.post(`${inv(weddingA)}/${id}/revoke`)).status, 403);
    assert.equal((await organizer.post(`${inv(weddingA)}/${id}/regenerate-token`)).status, 403);
    const stored = await env.prisma.invitation.findUniqueOrThrow({ where: { id } });
    assert.equal(stored.status, 'PUBLISHED');
    assert.equal(stored.token, token);
  });

  it('a member without INVITES_MANAGE sees nothing', async () => {
    const id = (await env.prisma.invitation.findFirstOrThrow({ where: { weddingId: weddingA } })).id;
    assert.equal((await staff.get(inv(weddingA))).status, 403);
    assert.equal((await staff.get(`${inv(weddingA)}/${id}`)).status, 403);
    assert.equal((await staff.download(`${inv(weddingA)}/${id}/qr.png`)).status, 403);
    assert.equal((await staff.post(`${inv(weddingA)}/${id}/revoke`)).status, 403);
  });

  it('anonymous callers get 401', async () => {
    assert.equal((await new Client().get(inv(weddingA))).status, 401);
    assert.equal((await new Client().download(`${inv(weddingA)}/x/qr.png`)).status, 401);
  });
});

describe('wedding isolation', () => {
  const snapshotB = async () => ({
    invitations: await env.prisma.invitation.findMany({
      where: { weddingId: weddingB },
      include: { events: true, attendees: true },
      orderBy: { id: 'asc' },
    }),
    notifications: await env.prisma.notification.count({ where: { weddingId: weddingB } }),
  });

  it("owner A gets 403 on every invitation route of wedding B", async () => {
    const before = await snapshotB();
    const b = inv(weddingB);
    assert.equal((await abebe.get(b)).status, 403);
    assert.equal((await abebe.get(`${b}/${invitationB}`)).status, 403);
    assert.equal((await abebe.post(b, { guestId: guestB })).status, 403);
    assert.equal((await abebe.post(`${b}/bulk`, { guestIds: [guestB] })).status, 403);
    assert.equal((await abebe.patch(`${b}/${invitationB}`, { displayName: 'Hacked' })).status, 403);
    for (const action of ['publish', 'unpublish', 'revoke', 'regenerate-token']) {
      assert.equal((await abebe.post(`${b}/${invitationB}/${action}`)).status, 403, action);
    }
    assert.equal((await abebe.post(`${b}/${invitationB}/share`, { channel: 'LINK' })).status, 403);
    assert.equal((await abebe.download(`${b}/${invitationB}/qr.png`)).status, 403);
    assert.equal((await abebe.download(`${b}/${invitationB}/qr.svg`)).status, 403);
    assert.deepEqual(await snapshotB(), before);
  });

  it("owner A cannot reach wedding B's invitation or guest through wedding A's URL", async () => {
    const before = await snapshotB();
    const a = inv(weddingA);
    assert.equal((await abebe.get(`${a}/${invitationB}`)).status, 404);
    assert.equal((await abebe.patch(`${a}/${invitationB}`, { displayName: 'Hacked' })).status, 404);
    for (const action of ['publish', 'unpublish', 'revoke', 'regenerate-token']) {
      assert.equal((await abebe.post(`${a}/${invitationB}/${action}`)).status, 404, action);
    }
    assert.equal((await abebe.post(`${a}/${invitationB}/share`, { channel: 'LINK' })).status, 404);
    assert.equal((await abebe.download(`${a}/${invitationB}/qr.png`)).status, 404);
    assert.equal((await abebe.post(a, { guestId: guestB })).status, 404);
    const mine = await newGuest('Mixed');
    assert.equal((await abebe.post(`${a}/bulk`, { guestIds: [mine, guestB] })).status, 404);
    assert.equal(await env.prisma.invitation.count({ where: { guestId: mine } }), 0);
    assert.deepEqual(await snapshotB(), before);
  });

  it('refuses a weddingId smuggled into the body', async () => {
    const guestId = await newGuest('Smuggle');
    const r = await abebe.post(inv(weddingA), { guestId, weddingId: weddingB });
    assert.equal(r.status, 400);
  });

  it("lists only the wedding's own guests", async () => {
    const r = await dawit.get(`${inv(weddingB)}?pageSize=100`);
    assert.equal(r.status, 200);
    const guestIds = r.json.data.map((row: { guest: { id: string } }) => row.guest.id);
    const own = await env.prisma.guest.findMany({ where: { weddingId: weddingB }, select: { id: true } });
    assert.deepEqual([...guestIds].sort(), own.map((g) => g.id).sort());
  });
});

describe('listing and dashboard counts', () => {
  it('filters by status and searches', async () => {
    const none = await abebe.get(`${inv(weddingA)}?status=NONE&pageSize=100`);
    assert.equal(none.status, 200);
    assert.ok(none.json.data.length > 0);
    assert.ok(none.json.data.every((row: { invitation: unknown }) => row.invitation === null));

    const revoked = await abebe.get(`${inv(weddingA)}?status=REVOKED`);
    assert.ok(revoked.json.data.length > 0);
    assert.ok(revoked.json.data.every((row: { invitation: { status: string } }) => row.invitation.status === 'REVOKED'));

    const found = await abebe.get(`${inv(weddingA)}?search=bekele%20family`);
    assert.ok(found.json.data.some((row: { invitation: { displayName: string } | null }) =>
      row.invitation?.displayName === 'The Bekele family'));

    assert.equal((await abebe.get(`${inv(weddingA)}?status=SENT`)).status, 400);
  });

  it('list counts and dashboard figures match the database', async () => {
    const count = (status?: 'DRAFT' | 'PUBLISHED' | 'REVOKED') =>
      env.prisma.invitation.count({ where: { weddingId: weddingA, ...(status ? { status } : {}) } });
    const [total, draft, published, revoked, guests] = await Promise.all([
      count(),
      count('DRAFT'),
      count('PUBLISHED'),
      count('REVOKED'),
      env.prisma.guest.count({ where: { weddingId: weddingA } }),
    ]);
    assert.ok(draft > 0 && published > 0 && revoked > 0, 'the tests above produced every status');

    const list = await abebe.get(inv(weddingA));
    assert.deepEqual(list.json.counts, {
      guests,
      notInvited: guests - total,
      draft,
      published,
      revoked,
    });

    const dash = await abebe.get(`/weddings/${weddingA}/dashboard`);
    assert.equal(dash.status, 200);
    assert.equal(dash.json.invitations, total);
    assert.equal(dash.json.invitesSent, published);
    assert.equal(dash.json.revokedInvitations, revoked);
    assert.equal(dash.json.guests, guests);
  });
});

// ── QR decoding helpers (independent of the API's renderer) ──

/** Decode a grayscale/RGB(A) 8-bit PNG and read the QR code in it. */
function decodePng(png: Buffer): string {
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG signature');
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (pos < png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.subarray(pos + 4, pos + 8).toString('ascii');
    const data = png.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      assert.equal(data[8], 8, 'bit depth');
      colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 6: 4 }[colorType as 0 | 2 | 6];
  assert.ok(channels, `color type ${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rgba = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      line[i] = (line[i] + pred) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const v = line.subarray(x * channels, x * channels + channels);
      const o = (y * width + x) * 4;
      rgba[o] = v[0];
      rgba[o + 1] = channels >= 3 ? v[1] : v[0];
      rgba[o + 2] = channels >= 3 ? v[2] : v[0];
      rgba[o + 3] = 255;
    }
    prev = line;
  }
  return decodeQR({ width, height, data: rgba });
}

/** Rasterize the API's SVG (axis-aligned rectangles) and read the QR code. */
function decodeSvg(svg: string): string {
  const n = Number(/viewBox="0 0 (\d+) \1"/.exec(svg)?.[1]);
  assert.ok(n > 20, 'square viewBox');
  const d = /<path[^>]* d="([^"]+)"/.exec(svg)?.[1] ?? '';
  const scale = 8;
  const size = n * scale;
  const rgba = new Uint8Array(size * size * 4).fill(255);
  for (const m of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) {
    const [x0, y0, w] = [Number(m[1]), Number(m[2]), Number(m[3])];
    for (let y = y0 * scale; y < (y0 + 1) * scale; y++) {
      for (let x = x0 * scale; x < (x0 + w) * scale; x++) {
        const o = (y * size + x) * 4;
        rgba[o] = rgba[o + 1] = rgba[o + 2] = 0;
      }
    }
  }
  return decodeQR({ width: size, height: size, data: rgba });
}
