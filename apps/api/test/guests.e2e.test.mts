/**
 * Guests (slice 2, spec §6): CRUD, categories, search/filter/sort/pagination,
 * spreadsheet import (parse -> preview -> confirm), CSV/Excel export,
 * permissions and wedding isolation on every route.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import {
  ACCOUNTS,
  Client,
  signIn,
  startTestEnvironment,
  type TestEnv,
} from './helpers.mts';

let env: TestEnv;
const abebe = new Client();
const staff = new Client();
const photographer = new Client();
let weddingA = '';
let weddingB = '';
let guestB = '';
let categoryB = '';
let friendsA = '';

const STAFF = { email: 'staff-guests@wedlink.dev', password: 'password123', name: 'Door Staff' };
const PHOTO = { email: 'photo-guests@wedlink.dev', password: 'password123', name: 'Photographer' };

async function addMember(
  account: { email: string; password: string; name: string },
  role: 'ENTRANCE_STAFF' | 'PHOTOGRAPHER',
  permissions: string[],
  client: Client,
) {
  await env.prisma.rateLimit.deleteMany();
  const signUp = await new Client().post('/auth/sign-up/email', account);
  assert.equal(signUp.status, 200, signUp.text);
  const user = await env.prisma.user.findUniqueOrThrow({ where: { email: account.email } });
  await env.prisma.weddingMembership.create({
    data: { userId: user.id, weddingId: weddingA, role, permissions },
  });
  await signIn(env, client, account.email, account.password);
}

before(async () => {
  env = await startTestEnvironment();
  await signIn(env, abebe, ACCOUNTS.abebe.email, ACCOUNTS.abebe.password);
  weddingA = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Abebe' } })).id;
  weddingB = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Dawit' } })).id;
  guestB = (await env.prisma.guest.findFirstOrThrow({ where: { weddingId: weddingB } })).id;
  categoryB = (
    await env.prisma.guestCategory.findFirstOrThrow({ where: { weddingId: weddingB } })
  ).id;
  friendsA = (
    await env.prisma.guestCategory.findFirstOrThrow({
      where: { weddingId: weddingA, name: 'Friends' },
    })
  ).id;
  await addMember(STAFF, 'ENTRANCE_STAFF', ['CHECKIN_SCAN', 'GUESTS_VIEW'], staff);
  await addMember(PHOTO, 'PHOTOGRAPHER', ['MEDIA_UPLOAD'], photographer);
});

after(async () => {
  await env?.stop();
});

const guests = (w: string) => `/weddings/${w}/guests`;
const categories = (w: string) => `/weddings/${w}/guest-categories`;

/** Everything wedding B owns that a guest route could touch. */
async function snapshotB() {
  return {
    guests: await env.prisma.guest.findMany({ where: { weddingId: weddingB }, orderBy: { id: 'asc' } }),
    categories: await env.prisma.guestCategory.findMany({
      where: { weddingId: weddingB },
      orderBy: { id: 'asc' },
    }),
    invitations: await env.prisma.invitation.count({ where: { weddingId: weddingB } }),
  };
}

describe('guest CRUD', () => {
  let id = '';

  it('creates a guest with normalized phone and email', async () => {
    const r = await abebe.post(guests(weddingA), {
      firstName: '  Liya ',
      lastName: 'Kassa',
      phone: '091-555 1234',
      email: 'Liya.Kassa@Example.COM',
      categoryId: friendsA,
    });
    assert.equal(r.status, 201, r.text);
    id = r.json.id;
    assert.equal(r.json.weddingId, weddingA);
    assert.equal(r.json.firstName, 'Liya');
    assert.equal(r.json.phone, '0915551234');
    assert.equal(r.json.email, 'liya.kassa@example.com');
    assert.equal(r.json.category.name, 'Friends');
    assert.equal(r.json.language, 'EN', 'falls back to the wedding default language');
  });

  it('refuses a phone or email another guest of this wedding already has', async () => {
    const phone = await abebe.post(guests(weddingA), { firstName: 'Copy', phone: '0915 551 234' });
    assert.equal(phone.status, 409, phone.text);
    const email = await abebe.post(guests(weddingA), { firstName: 'Copy', email: 'LIYA.kassa@example.com' });
    assert.equal(email.status, 409, email.text);
    assert.equal(await env.prisma.guest.count({ where: { firstName: 'Copy' } }), 0);
  });

  it("allows the same phone as a guest of another wedding", async () => {
    // 0933445566 belongs to Henok in wedding B.
    const r = await abebe.post(guests(weddingA), { firstName: 'Shared', phone: '0933445566' });
    assert.equal(r.status, 201, r.text);
  });

  it('rejects invalid phone and email', async () => {
    assert.equal((await abebe.post(guests(weddingA), { firstName: 'X', phone: '12ab' })).status, 400);
    assert.equal((await abebe.post(guests(weddingA), { firstName: 'X', email: 'nope' })).status, 400);
    assert.equal((await abebe.post(guests(weddingA), { lastName: 'NoFirst' })).status, 400);
  });

  it('reads and updates a guest, and clears optional fields with null', async () => {
    assert.equal((await abebe.get(`${guests(weddingA)}/${id}`)).status, 200);
    const r = await abebe.patch(`${guests(weddingA)}/${id}`, {
      displayName: 'Ms. Liya Kassa',
      categoryId: null,
      email: null,
      language: 'AM',
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.displayName, 'Ms. Liya Kassa');
    assert.equal(r.json.category, null);
    assert.equal(r.json.email, null);
    assert.equal(r.json.language, 'AM');
    assert.equal(r.json.phone, '0915551234', 'untouched fields keep their value');
  });

  it('rejects null for required fields instead of failing with 500', async () => {
    for (const body of [{ firstName: null }, { language: null }, { firstName: '   ' }]) {
      const r = await abebe.patch(`${guests(weddingA)}/${id}`, body);
      assert.equal(r.status, 400, `${JSON.stringify(body)} -> ${r.status} ${r.text}`);
    }
    const stored = await env.prisma.guest.findUniqueOrThrow({ where: { id } });
    assert.equal(stored.firstName, 'Liya');
    assert.equal(stored.language, 'AM');
  });

  it('deletes a guest', async () => {
    const r = await abebe.delete(`${guests(weddingA)}/${id}`);
    assert.equal(r.status, 204);
    assert.equal((await abebe.get(`${guests(weddingA)}/${id}`)).status, 404);
  });

  it('refuses to delete a guest who has been checked in', async () => {
    const invitation = await env.prisma.invitation.findFirstOrThrow({
      where: { weddingId: weddingA },
      include: { guest: true },
    });
    const event = await env.prisma.weddingEvent.findFirstOrThrow({ where: { weddingId: weddingA } });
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
    const r = await abebe.delete(`${guests(weddingA)}/${invitation.guestId}`);
    assert.equal(r.status, 409);
    assert.equal(await env.prisma.guest.count({ where: { id: invitation.guestId } }), 1);
  });
});

describe('search, filter, sort and pagination', () => {
  it('finds a guest by several words across first and last name', async () => {
    const r = await abebe.get(`${guests(weddingA)}?search=selam%20tes`);
    assert.equal(r.status, 200);
    assert.deepEqual(
      r.json.data.map((g: { firstName: string }) => g.firstName),
      ['Selam'],
    );
  });

  it('finds a guest by phone typed with separators', async () => {
    const r = await abebe.get(`${guests(weddingA)}?search=${encodeURIComponent('0922-334')}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.data.map((g: { firstName: string }) => g.firstName), ['Dawit']);
  });

  it('filters by category and by "no category"', async () => {
    const friends = await abebe.get(`${guests(weddingA)}?categoryId=${friendsA}`);
    assert.ok(friends.json.data.length > 0);
    assert.ok(friends.json.data.every((g: { category: { id: string } }) => g.category?.id === friendsA));

    const none = await abebe.get(`${guests(weddingA)}?categoryId=none`);
    assert.ok(none.json.data.every((g: { category: unknown }) => g.category === null));
  });

  it("a category id of another wedding finds nothing", async () => {
    const r = await abebe.get(`${guests(weddingA)}?categoryId=${categoryB}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.pagination.total, 0);
  });

  it('sorts by name both ways', async () => {
    const asc = await abebe.get(`${guests(weddingA)}?sort=name&order=asc&pageSize=100`);
    const names = asc.json.data.map((g: { firstName: string }) => g.firstName);
    assert.deepEqual(names, [...names].sort((a: string, b: string) => a.localeCompare(b)));
    const desc = await abebe.get(`${guests(weddingA)}?sort=name&order=desc&pageSize=100`);
    assert.deepEqual(
      desc.json.data.map((g: { firstName: string }) => g.firstName),
      [...names].reverse(),
    );
  });

  it('pages through the list without overlap', async () => {
    const total = await env.prisma.guest.count({ where: { weddingId: weddingA } });
    const p1 = await abebe.get(`${guests(weddingA)}?pageSize=2&page=1`);
    const p2 = await abebe.get(`${guests(weddingA)}?pageSize=2&page=2`);
    assert.equal(p1.json.pagination.total, total);
    assert.equal(p1.json.pagination.pages, Math.ceil(total / 2));
    assert.equal(p1.json.data.length, 2);
    const ids1 = p1.json.data.map((g: { id: string }) => g.id);
    assert.ok(p2.json.data.every((g: { id: string }) => !ids1.includes(g.id)));
  });

  it('rejects unknown sort fields and oversized pages', async () => {
    assert.equal((await abebe.get(`${guests(weddingA)}?sort=phone`)).status, 400);
    assert.equal((await abebe.get(`${guests(weddingA)}?pageSize=101`)).status, 400);
    assert.equal((await abebe.get(`${guests(weddingA)}?page=0`)).status, 400);
  });
});

describe('categories', () => {
  let id = '';

  it('creates, renames and refuses a case-insensitive duplicate', async () => {
    const r = await abebe.post(categories(weddingA), { name: '  Church   friends ' });
    assert.equal(r.status, 201, r.text);
    id = r.json.id;
    assert.equal(r.json.name, 'Church friends');
    assert.equal((await abebe.post(categories(weddingA), { name: 'FAMILY' })).status, 409);
    const renamed = await abebe.patch(`${categories(weddingA)}/${id}`, { name: 'Church' });
    assert.equal(renamed.status, 200, renamed.text);
    assert.equal(renamed.json.name, 'Church');
  });

  it('deleting a category keeps its guests, without a category', async () => {
    const g = await abebe.post(guests(weddingA), { firstName: 'Kidist', categoryId: id });
    assert.equal(g.status, 201);
    assert.equal((await abebe.delete(`${categories(weddingA)}/${id}`)).status, 204);
    const stored = await env.prisma.guest.findUniqueOrThrow({ where: { id: g.json.id } });
    assert.equal(stored.categoryId, null);
  });
});

describe('wedding isolation', () => {
  it("owner A gets 403 on every guest route of wedding B", async () => {
    const before = await snapshotB();
    const calls = [
      abebe.get(guests(weddingB)),
      abebe.get(`${guests(weddingB)}/${guestB}`),
      abebe.get(`${guests(weddingB)}/export`),
      abebe.post(guests(weddingB), { firstName: 'Intruder' }),
      abebe.patch(`${guests(weddingB)}/${guestB}`, { firstName: 'Hacked' }),
      abebe.delete(`${guests(weddingB)}/${guestB}`),
      abebe.upload(`${guests(weddingB)}/import/parse`, 'g.csv', Buffer.from('Name\nIntruder\n')),
      abebe.post(`${guests(weddingB)}/import/preview`, { columns: ['firstName'], rows: [['Intruder']] }),
      abebe.post(`${guests(weddingB)}/import`, { columns: ['firstName'], rows: [['Intruder']] }),
      abebe.get(categories(weddingB)),
      abebe.post(categories(weddingB), { name: 'Intruders' }),
      abebe.patch(`${categories(weddingB)}/${categoryB}`, { name: 'Hacked' }),
      abebe.delete(`${categories(weddingB)}/${categoryB}`),
    ];
    for (const r of await Promise.all(calls)) assert.equal(r.status, 403, r.text);
    assert.deepEqual(await snapshotB(), before);
  });

  it("wedding B's guest and category through wedding A's URL are 404 and unchanged", async () => {
    const before = await snapshotB();
    assert.equal((await abebe.get(`${guests(weddingA)}/${guestB}`)).status, 404);
    assert.equal((await abebe.patch(`${guests(weddingA)}/${guestB}`, { firstName: 'Hacked' })).status, 404);
    assert.equal((await abebe.delete(`${guests(weddingA)}/${guestB}`)).status, 404);
    assert.equal((await abebe.patch(`${categories(weddingA)}/${categoryB}`, { name: 'Hacked' })).status, 404);
    assert.equal((await abebe.delete(`${categories(weddingA)}/${categoryB}`)).status, 404);
    assert.deepEqual(await snapshotB(), before);
  });

  it('refuses IDs smuggled in the request body', async () => {
    const before = await snapshotB();
    const smuggled = await abebe.post(guests(weddingA), { firstName: 'Smuggled', weddingId: weddingB });
    assert.equal(smuggled.status, 400);
    const foreignCategory = await abebe.post(guests(weddingA), { firstName: 'Smuggled', categoryId: categoryB });
    assert.equal(foreignCategory.status, 400);

    const mine = await env.prisma.guest.findFirstOrThrow({ where: { weddingId: weddingA } });
    for (const body of [{ categoryId: categoryB }, { weddingId: weddingB }, { id: guestB }]) {
      const r = await abebe.patch(`${guests(weddingA)}/${mine.id}`, body);
      assert.equal(r.status, 400, JSON.stringify(body));
    }
    const imp = await abebe.post(`${guests(weddingA)}/import`, {
      columns: ['firstName'],
      rows: [['Smuggled']],
      weddingId: weddingB,
    });
    assert.equal(imp.status, 400);

    assert.equal(await env.prisma.guest.count({ where: { firstName: 'Smuggled' } }), 0);
    assert.deepEqual(await env.prisma.guest.findUniqueOrThrow({ where: { id: mine.id } }), mine);
    assert.deepEqual(await snapshotB(), before);
  });
});

describe('permissions', () => {
  it('GUESTS_VIEW can read and export but not change or import', async () => {
    assert.equal((await staff.get(guests(weddingA))).status, 200);
    assert.equal((await staff.get(categories(weddingA))).status, 200);
    assert.equal((await staff.download(`${guests(weddingA)}/export`)).status, 200);
    const target = (await env.prisma.guest.findFirstOrThrow({ where: { weddingId: weddingA } })).id;
    const writes = [
      staff.post(guests(weddingA), { firstName: 'Staffer' }),
      staff.patch(`${guests(weddingA)}/${target}`, { firstName: 'Changed' }),
      staff.delete(`${guests(weddingA)}/${target}`),
      staff.post(categories(weddingA), { name: 'Staff' }),
      staff.upload(`${guests(weddingA)}/import/parse`, 'g.csv', Buffer.from('Name\nStaffer\n')),
      staff.post(`${guests(weddingA)}/import/preview`, { columns: ['firstName'], rows: [['Staffer']] }),
      staff.post(`${guests(weddingA)}/import`, { columns: ['firstName'], rows: [['Staffer']] }),
    ];
    for (const r of await Promise.all(writes)) assert.equal(r.status, 403, r.text);
    assert.equal(await env.prisma.guest.count({ where: { firstName: { in: ['Staffer', 'Changed'] } } }), 0);
  });

  it('a member without GUESTS_VIEW cannot read the guest list', async () => {
    assert.equal((await photographer.get(guests(weddingA))).status, 403);
    assert.equal((await photographer.download(`${guests(weddingA)}/export`)).status, 403);
    assert.equal((await photographer.get(categories(weddingA))).status, 403);
  });

  it('anonymous callers get 401', async () => {
    assert.equal((await new Client().get(guests(weddingA))).status, 401);
    assert.equal((await new Client().download(`${guests(weddingA)}/export`)).status, 401);
  });
});

describe('import', () => {
  const parse = (name: string, bytes: Uint8Array) =>
    abebe.upload(`${guests(weddingA)}/import/parse`, name, bytes);

  it('parses a CSV and suggests a column mapping', async () => {
    const csv = 'Name,Phone,E-mail,Group,Seat\r\nAlmaz Tadesse,0944 111 222,almaz@example.com,Neighbours,12\r\n';
    const r = await parse('guests.csv', Buffer.from(csv));
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.headers, ['Name', 'Phone', 'E-mail', 'Group', 'Seat']);
    assert.deepEqual(r.json.suggestedMapping, ['fullName', 'phone', 'email', 'category', null]);
    assert.deepEqual(r.json.rows, [['Almaz Tadesse', '0944 111 222', 'almaz@example.com', 'Neighbours', '12']]);
    assert.deepEqual(r.json.lines, [2]);
  });

  it('parses an .xlsx workbook', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Guests');
    ws.addRow(['First name', 'Last name', 'Phone']);
    ws.addRow(['Bethlehem', 'Alemu', 251911000222]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await parse('guests.xlsx', buf);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.suggestedMapping, ['firstName', 'lastName', 'phone']);
    assert.deepEqual(r.json.rows, [['Bethlehem', 'Alemu', '251911000222']]);
  });

  const columns = ['fullName', 'phone', 'email', 'category'];
  const rows = [
    ['Almaz Tadesse', '0944 111 222', 'almaz@example.com', 'Neighbours'], // 0 valid, new category
    ['Selam Again', '0911-223-344', '', ''], // 1 duplicate of existing Selam (phone)
    ['Yonas Bekele', '0955 000 111', '', 'friends'], // 2 valid, existing category (case-insensitive)
    ['Yonas Copy', '0955000111', '', ''], // 3 duplicate of line 4 in this file
    ['', '0966 000 111', '', ''], // 4 invalid: no name
    ['Bad Email', '', 'not-an-email', ''], // 5 invalid email
    ['Excluded Person', '0977 000 111', '', ''], // 6 valid, the user leaves it out
  ];

  it('previews: validates rows and finds duplicates in the wedding and in the file', async () => {
    const before = await env.prisma.guest.count();
    const r = await abebe.post(`${guests(weddingA)}/import/preview`, { columns, rows });
    assert.equal(r.status, 200, r.text);
    const status = r.json.rows.map((x: { status: string }) => x.status);
    assert.deepEqual(status, ['valid', 'duplicate', 'valid', 'duplicate', 'invalid', 'invalid', 'valid']);
    assert.equal(r.json.rows[1].duplicateOf.source, 'existing');
    assert.equal(r.json.rows[3].duplicateOf.source, 'file');
    assert.equal(r.json.rows[3].duplicateOf.line, 4);
    assert.equal(r.json.rows[2].guest.category, 'Friends');
    assert.deepEqual(r.json.summary, { total: 7, valid: 3, invalid: 2, duplicates: 2, excluded: 0 });
    assert.deepEqual(r.json.newCategories, ['Neighbours']);
    assert.equal(await env.prisma.guest.count(), before, 'preview writes nothing');
  });

  it('confirms: creates only valid, non-excluded rows and reports the rest', async () => {
    const beforeB = await snapshotB();
    const r = await abebe.post(`${guests(weddingA)}/import`, {
      columns,
      rows,
      exclude: [6],
      fileName: 'guests.csv',
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.created, 2);
    assert.equal(r.json.excluded, 1);
    assert.equal(r.json.invalid, 2);
    assert.equal(r.json.duplicates, 2);
    assert.equal(r.json.total, 7);
    assert.deepEqual(r.json.categoriesCreated, ['Neighbours']);
    assert.deepEqual(
      r.json.skipped.map((s: { line: number }) => s.line),
      [3, 5, 6, 7],
    );

    const almaz = await env.prisma.guest.findFirstOrThrow({
      where: { weddingId: weddingA, firstName: 'Almaz' },
      include: { category: true },
    });
    assert.equal(almaz.lastName, 'Tadesse');
    assert.equal(almaz.phone, '0944111222');
    assert.equal(almaz.category?.name, 'Neighbours');
    assert.equal(await env.prisma.guest.count({ where: { firstName: 'Excluded' } }), 0);
    assert.equal(await env.prisma.guest.count({ where: { firstName: 'Selam', lastName: 'Again' } }), 0);
    assert.deepEqual(await snapshotB(), beforeB, 'wedding B unchanged');

    const audit = await env.prisma.auditLog.findFirstOrThrow({
      where: { weddingId: weddingA, action: 'GUESTS_IMPORTED' },
    });
    assert.equal((audit.metadata as { created: number }).created, 2);
  });

  it('importing the same file again creates nothing', async () => {
    const r = await abebe.post(`${guests(weddingA)}/import`, { columns, rows, exclude: [6] });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.created, 0);
    assert.equal(r.json.duplicates, 4);
  });

  it('excluding the first of two rows sharing a phone imports the second', async () => {
    const pair = [
      ['Wrong Row', '0988 123 456', '', ''],
      ['Right Row', '0988123456', '', ''],
    ];
    const preview = await abebe.post(`${guests(weddingA)}/import/preview`, {
      columns,
      rows: pair,
      exclude: [0],
    });
    assert.equal(preview.status, 200, preview.text);
    assert.deepEqual(preview.json.rows.map((x: { status: string }) => x.status), ['valid', 'valid']);
    assert.deepEqual(preview.json.summary, { total: 2, valid: 1, invalid: 0, duplicates: 0, excluded: 1 });

    const r = await abebe.post(`${guests(weddingA)}/import`, { columns, rows: pair, exclude: [0] });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.created, 1);
    assert.equal(r.json.duplicates, 0);
    assert.equal(await env.prisma.guest.count({ where: { weddingId: weddingA, firstName: 'Right' } }), 1);
    assert.equal(await env.prisma.guest.count({ where: { firstName: 'Wrong' } }), 0);
  });

  it('rejects an excluded index that does not exist and malformed rows', async () => {
    const bad = [
      { columns: ['firstName'], rows: [['A']], exclude: [5] },
      { columns: ['firstName'], rows: [['A', 'extra']] },
      { columns: ['firstName'], rows: [[{ evil: true }]] },
      { columns: ['firstName', 'firstName'], rows: [['A', 'B']] },
      { columns: ['weddingId'], rows: [['x']] },
      { columns: ['phone'], rows: [['0911']] },
    ];
    for (const body of bad) {
      const r = await abebe.post(`${guests(weddingA)}/import`, body);
      assert.equal(r.status, 400, `${JSON.stringify(body)} -> ${r.status}`);
    }
  });

  it('accepts a large file that is within the import limits', async () => {
    // 1500 rows with long notes: about 1.5 MB of JSON, more than the
    // default 1 MB body limit but less than the 2 MB file limit.
    const big = Array.from({ length: 1500 }, (_, i) => [`Guest${i}`, 'n'.repeat(900)]);
    const body = { columns: ['firstName', 'notes'], rows: big };
    assert.ok(JSON.stringify(body).length > 1024 * 1024);
    const preview = await abebe.post(`${guests(weddingA)}/import/preview`, body);
    assert.equal(preview.status, 200, preview.text.slice(0, 200));
    assert.equal(preview.json.summary.valid, 1500);
    const confirm = await abebe.post(`${guests(weddingA)}/import`, {
      ...body,
      exclude: big.map((_, i) => i),
    });
    assert.equal(confirm.status, 200, confirm.text.slice(0, 200));
    assert.equal(confirm.json.created, 0);
  });
});

/** A one-entry zip whose headers claim `declaredSize` uncompressed bytes. */
function zipWithOneEntry(name: string, content: Buffer, declaredSize: number): Buffer {
  const data = deflateRawSync(content);
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(declaredSize, 22);
  local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(declaredSize, 24);
  central.writeUInt16LE(n.length, 28);
  central.writeUInt32LE(0, 42);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(46 + n.length, 12);
  eocd.writeUInt32LE(30 + n.length + data.length, 16);
  return Buffer.concat([local, n, data, central, n, eocd]);
}

describe('upload limits and fake files', () => {
  const parse = (name: string, bytes: Uint8Array) =>
    abebe.upload(`${guests(weddingA)}/import/parse`, name, bytes);

  it('refuses a file over 2 MB with 413', async () => {
    const r = await parse('big.csv', Buffer.alloc(2 * 1024 * 1024 + 1, 'a'));
    assert.equal(r.status, 413, r.text);
  });

  it('refuses files whose content does not match their type', async () => {
    const zip = zipWithOneEntry('hello.txt', Buffer.from('hello'), 5);
    const cases: Array<[string, Uint8Array]> = [
      ['guests.xlsx', Buffer.from('Name\nAlmaz\n')], // text renamed to .xlsx
      ['guests.csv', zip], // zip renamed to .csv
      ['guests.csv', Buffer.from([0x4e, 0x61, 0xc3, 0x28, 0xff, 0x0a])], // not UTF-8
      ['guests.xlsx', zip], // a zip that is not a workbook
      ['guests.xls', Buffer.from('x')],
      ['guests.exe', Buffer.from('MZ')],
      ['guests', Buffer.from('Name\nA\n')],
    ];
    for (const [name, bytes] of cases) {
      const r = await parse(name, bytes);
      assert.equal(r.status, 400, `${name}: ${r.status} ${r.text}`);
    }
  });

  it('refuses a zip bomb even when its headers understate the size', async () => {
    // 50 MB of zeros deflates to about 50 KB; the headers claim 100 bytes.
    const bomb = zipWithOneEntry('xl/workbook.xml', Buffer.alloc(50 * 1024 * 1024), 100);
    assert.ok(bomb.length < 2 * 1024 * 1024);
    const r = await parse('bomb.xlsx', bomb);
    assert.equal(r.status, 400, r.text);
    assert.match(r.json.message, /too large once unpacked/);
  });

  it('refuses a file with no file field, or a header row only', async () => {
    const wrongField = await abebe.upload(`${guests(weddingA)}/import/parse`, 'g.csv', Buffer.from('a\nb'), 'upload');
    assert.equal(wrongField.status, 400);
    assert.equal((await parse('g.csv', Buffer.from('Name,Phone\r\n'))).status, 400);
    assert.equal((await parse('g.csv', Buffer.from(''))).status, 400);
  });
});

describe('export', () => {
  const formulaGuest = {
    firstName: '=HYPERLINK("http://evil.example","Click")',
    lastName: '+SUM(1,2)',
    displayName: '-2+3',
    notes: '@cmd; next;=1+1',
    phone: '+251911000999',
  };

  before(async () => {
    const r = await abebe.post(guests(weddingA), formulaGuest);
    assert.equal(r.status, 201, r.text);
  });

  it("CSV holds exactly this wedding's guests", async () => {
    const r = await abebe.download(`${guests(weddingA)}/export?format=csv`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /text\/csv/);
    assert.match(r.headers.get('content-disposition') ?? '', /attachment; filename="guests-abebe-hana-/);
    const text = r.body.toString('utf8');
    assert.ok(text.startsWith('\uFEFF'), 'BOM so Excel reads UTF-8');
    const lines = text.trim().split('\r\n');
    const count = await env.prisma.guest.count({ where: { weddingId: weddingA } });
    assert.equal(lines.length, count + 1);
    for (const g of await env.prisma.guest.findMany({ where: { weddingId: weddingB } })) {
      assert.ok(!text.includes(g.firstName + ','), `wedding B guest ${g.firstName} leaked`);
    }
  });

  it('CSV cells cannot run as formulas', async () => {
    const r = await abebe.download(`${guests(weddingA)}/export?format=csv`);
    const line = r.body
      .toString('utf8')
      .split('\r\n')
      .find((l) => l.includes('HYPERLINK'))!;
    assert.ok(line.startsWith(`"'=HYPERLINK(""http://evil.example"",""Click"")"`), line);
    assert.ok(line.includes(`"'+SUM(1,2)"`), line);
    assert.ok(line.includes(`'-2+3`), line);
    // Quoted, so a spreadsheet that splits on ";" keeps it in one cell.
    assert.ok(line.includes(`"'@cmd; next;=1+1"`), line);
    // A phone number is a plain signed number and stays as it is.
    assert.ok(line.includes(',+251911000999,'), line);
  });

  it('Excel export holds only text cells, never formulas', async () => {
    const r = await abebe.download(`${guests(weddingA)}/export?format=xlsx`);
    assert.equal(r.status, 200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0];
    const count = await env.prisma.guest.count({ where: { weddingId: weddingA } });
    assert.equal(ws.actualRowCount, count + 1);
    let found = false;
    ws.eachRow((row) =>
      row.eachCell((cell) => {
        assert.notEqual(cell.type, ExcelJS.ValueType.Formula);
        assert.equal(cell.formula, undefined);
        if (cell.value === formulaGuest.firstName) found = true;
      }),
    );
    assert.ok(found, 'the value is kept as text');
  });

  it('rejects an unknown format', async () => {
    assert.equal((await abebe.download(`${guests(weddingA)}/export?format=pdf`)).status, 400);
  });

  it('an exported CSV can be imported back', async () => {
    const csv = await abebe.download(`${guests(weddingA)}/export?format=csv`);
    const r = await abebe.upload(`${guests(weddingA)}/import/parse`, 'export.csv', csv.body);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.suggestedMapping.slice(0, 8), [
      'firstName',
      'lastName',
      'displayName',
      'phone',
      'email',
      'category',
      'language',
      'notes',
    ]);
  });
});

describe('guest list invitation status', () => {
  it('shows each guest’s invitation and RSVP status, never the token', async () => {
    const dawit = await env.prisma.invitation.findFirstOrThrow({
      where: { weddingId: weddingA, displayName: 'Dawit Bekele' },
    });
    await env.prisma.rSVPResponse.update({
      where: { invitationId: dawit.id },
      data: { status: 'CONFIRMED', confirmedCount: 2 },
    });
    const r = await abebe.get(`${guests(weddingA)}?search=Dawit&pageSize=100`);
    assert.equal(r.status, 200, r.text);
    const row = r.json.data.find((g: { id: string }) => g.id === dawit.guestId);
    assert.deepEqual(row.invitation, {
      id: dawit.id,
      status: 'PUBLISHED',
      type: 'GROUP',
      maxAttendees: 3,
      rsvp: { status: 'CONFIRMED', confirmedCount: 2 },
    });
    assert.ok(!r.text.includes(dawit.token), 'no token in the guest list');

    const fresh = await abebe.post(guests(weddingA), { firstName: 'Uninvited' });
    const list = await abebe.get(`${guests(weddingA)}?search=Uninvited`);
    assert.equal(list.json.data.find((g: { id: string }) => g.id === fresh.json.id).invitation, null);
  });
});
