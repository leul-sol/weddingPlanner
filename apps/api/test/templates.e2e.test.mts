/**
 * Invitation designer (slice 8, spec §5.1, §5.2): the built-in library,
 * per-wedding copies, config validation, choosing the design guests see,
 * the guest page following it live, isolation and permissions.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, Client, signIn, startTestEnvironment, type TestEnv } from './helpers.mts';

let env: TestEnv;
const abebe = new Client();
const dawit = new Client();
const organizer = new Client();
const anonymous = new Client();
let weddingA = '';
let weddingB = '';
let selamToken = '';
let globals: { id: string; key: string; name: string; config: Config }[] = [];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Config = any;
const base = (w: string) => `/weddings/${w}/templates`;
const page = () => anonymous.get(`/public/invitations/${selamToken}`);

before(async () => {
  env = await startTestEnvironment();
  await signIn(env, abebe, ACCOUNTS.abebe.email, ACCOUNTS.abebe.password);
  await signIn(env, dawit, ACCOUNTS.dawit.email, ACCOUNTS.dawit.password);
  await signIn(env, organizer, ACCOUNTS.organizer.email, ACCOUNTS.organizer.password);
  weddingA = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Abebe' } })).id;
  weddingB = (await env.prisma.wedding.findFirstOrThrow({ where: { groomName: 'Dawit' } })).id;
  selamToken = (
    await env.prisma.invitation.findFirstOrThrow({ where: { weddingId: weddingA, displayName: 'Selam Tesfaye' } })
  ).token;
});

after(async () => {
  await env?.stop();
});

async function copyOf(key: string, client = abebe, wedding = weddingA) {
  const g = globals.find((t) => t.key === key)!;
  const r = await client.post(`${base(wedding)}/${g.id}/customize`, {});
  assert.equal(r.status, 201, r.text);
  return r.json;
}

describe('library', () => {
  it('has the built-in templates, in order, for any signed-in user', async () => {
    const r = await organizer.get('/templates');
    assert.equal(r.status, 200, r.text);
    globals = r.json;
    assert.deepEqual(
      globals.map((t) => t.key),
      ['LUXURY_GOLD', 'MODERN_MINIMAL', 'GARDEN', 'HABESHA_TILET'],
    );
    for (const t of globals) {
      assert.equal(t.config.version, 1);
      assert.ok(t.config.texts.EN.greeting && t.config.texts.AM.greeting, 'copy in both languages');
    }
    assert.equal(await env.prisma.invitationTemplate.count({ where: { key: { not: null } } }), 4, 'no duplicates');
    assert.equal((await anonymous.get('/templates')).status, 401);
  });

  it('defaults a wedding to the design named by its theme', async () => {
    const r = await abebe.get(base(weddingA));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.activeTemplateId, globals.find((t) => t.key === 'LUXURY_GOLD')!.id);
    assert.deepEqual(r.json.custom, []);

    const p = await page();
    assert.deepEqual(p.json.template, globals[0].config, 'guests see Luxury Gold');
  });
});

describe('customizing', () => {
  it('copies a library template into the wedding without touching the original', async () => {
    const copy = await copyOf('GARDEN');
    assert.equal(copy.isGlobal, false);
    assert.equal(copy.key, null);
    assert.equal(copy.name, 'Garden (custom)');
    const row = await env.prisma.invitationTemplate.findUniqueOrThrow({ where: { id: copy.id } });
    assert.equal(row.weddingId, weddingA);

    const config = structuredClone(copy.config);
    config.palette.primary = '#7b2d26';
    config.texts.AM.greeting = 'ውድ {guest}፣ እንኳን ደህና መጡ';
    const r = await abebe.patch(`${base(weddingA)}/${copy.id}`, { name: 'Our garden', config });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.name, 'Our garden');
    assert.equal(r.json.config.palette.primary, '#7B2D26', 'colours are normalized');
    assert.equal(r.json.config.texts.AM.greeting, 'ውድ {guest}፣ እንኳን ደህና መጡ');

    const garden = (await abebe.get('/templates')).json.find((t: { key: string }) => t.key === 'GARDEN');
    assert.deepEqual(garden.config, globals.find((t) => t.key === 'GARDEN')!.config, 'global unchanged');
  });

  it('never edits or deletes a library template', async () => {
    const gold = globals[0];
    const config = structuredClone(gold.config);
    config.palette.primary = '#000000';
    assert.equal((await abebe.patch(`${base(weddingA)}/${gold.id}`, { config })).status, 404);
    assert.equal((await abebe.delete(`${base(weddingA)}/${gold.id}`)).status, 404);
    const row = await env.prisma.invitationTemplate.findUniqueOrThrow({ where: { id: gold.id } });
    assert.deepEqual(row.config, gold.config);
  });

  it('rejects invalid configs', async () => {
    const copy = await copyOf('LUXURY_GOLD');
    const good = copy.config;
    const bad: Config[] = [
      { ...good, layout: 'GRUNGE' },
      { ...good, version: 2 },
      { ...good, css: 'body{}' },
      { ...good, palette: { ...good.palette, primary: 'red' } },
      { ...good, palette: { ...good.palette, primary: '#fff; background:url(x)' } },
      { ...good, palette: { ...good.palette, extra: '#FFFFFF' } },
      { ...good, fonts: { heading: 'Comic Sans', body: 'SANS' } },
      { ...good, fonts: { heading: 'SCRIPT', body: 'SCRIPT' } },
      { ...good, texts: { EN: good.texts.EN } },
      { ...good, texts: { ...good.texts, FR: good.texts.EN } },
      { ...good, texts: { ...good.texts, EN: { ...good.texts.EN, closing: 'x'.repeat(301) } } },
      { ...good, texts: { ...good.texts, EN: { ...good.texts.EN, greeting: 42 } } },
      'not an object',
      [],
    ];
    for (const config of bad) {
      const r = await abebe.patch(`${base(weddingA)}/${copy.id}`, { config });
      assert.equal(r.status, 400, JSON.stringify(config).slice(0, 120));
    }
    assert.equal((await abebe.patch(`${base(weddingA)}/${copy.id}`, { name: '' })).status, 400);
    assert.equal((await abebe.patch(`${base(weddingA)}/${copy.id}`, { name: 'x'.repeat(81) })).status, 400);
    const row = await env.prisma.invitationTemplate.findUniqueOrThrow({ where: { id: copy.id } });
    assert.deepEqual(row.config, good, 'nothing was saved');
  });

  it('stores markup in wording as plain text', async () => {
    const copy = await copyOf('LUXURY_GOLD');
    const config = structuredClone(copy.config);
    config.texts.EN.closing = '<img src=x onerror=alert(1)>';
    const r = await abebe.patch(`${base(weddingA)}/${copy.id}`, { config });
    assert.equal(r.status, 200);
    assert.equal(r.json.config.texts.EN.closing, '<img src=x onerror=alert(1)>');
  });

  it('limits the number of copies per wedding', async () => {
    const existing = await env.prisma.invitationTemplate.count({ where: { weddingId: weddingA } });
    const results = await Promise.all(
      Array.from({ length: 22 - existing }, () =>
        abebe.post(`${base(weddingA)}/${globals[1].id}/customize`, {}),
      ),
    );
    assert.equal(results.filter((r) => r.status === 409).length, 2, results.map((r) => r.status).join(','));
    assert.equal(await env.prisma.invitationTemplate.count({ where: { weddingId: weddingA } }), 20);
    // Make room again for the next tests.
    const extra = await env.prisma.invitationTemplate.findMany({
      where: { weddingId: weddingA, name: 'Modern Minimal (custom)' },
      select: { id: true },
    });
    for (const { id } of extra) assert.equal((await abebe.delete(`${base(weddingA)}/${id}`)).status, 204);
  });
});

describe('the design guests see', () => {
  it('follows the chosen design and its edits at once', async () => {
    const copy = await copyOf('HABESHA_TILET');
    const used = await abebe.post(`${base(weddingA)}/${copy.id}/use`);
    assert.equal(used.status, 200, used.text);
    assert.equal(used.json.activeTemplateId, copy.id);
    assert.deepEqual((await page()).json.template, copy.config);

    const config = structuredClone(copy.config);
    config.texts.EN.invite = 'Join us under the jacaranda trees for the wedding of';
    await abebe.patch(`${base(weddingA)}/${copy.id}`, { config });
    const p = await page();
    assert.equal(p.json.template.texts.EN.invite, 'Join us under the jacaranda trees for the wedding of');
    assert.ok(!p.text.includes(copy.id), 'no template ids on the public page');

    // A library design can be used directly too.
    const modern = globals.find((t) => t.key === 'MODERN_MINIMAL')!;
    await abebe.post(`${base(weddingA)}/${modern.id}/use`);
    assert.equal((await page()).json.template.layout, 'MODERN');
    await abebe.post(`${base(weddingA)}/${copy.id}/use`);
  });

  it('falls back to the default design when the chosen copy is deleted', async () => {
    const { activeTemplateId } = (await abebe.get(base(weddingA))).json;
    assert.equal((await abebe.delete(`${base(weddingA)}/${activeTemplateId}`)).status, 204);
    const w = await env.prisma.wedding.findUniqueOrThrow({ where: { id: weddingA } });
    assert.equal(w.invitationTemplateId, null);
    assert.deepEqual((await page()).json.template, globals[0].config);
    assert.equal((await abebe.get(base(weddingA))).json.activeTemplateId, globals[0].id);
  });
});

describe('isolation and permissions', () => {
  it('keeps each wedding’s copies to itself', async () => {
    const mine = await copyOf('GARDEN');
    const theirs = await copyOf('GARDEN', dawit, weddingB);

    // Through their own wedding, other weddings' copies do not exist.
    assert.equal((await dawit.patch(`${base(weddingB)}/${mine.id}`, { name: 'Stolen' })).status, 404);
    assert.equal((await dawit.delete(`${base(weddingB)}/${mine.id}`)).status, 404);
    assert.equal((await dawit.post(`${base(weddingB)}/${mine.id}/use`)).status, 404);
    assert.equal((await dawit.post(`${base(weddingB)}/${mine.id}/customize`, {})).status, 404);
    assert.equal((await abebe.post(`${base(weddingA)}/${theirs.id}/use`)).status, 404);
    // Through the other wedding's URL, access is refused.
    assert.equal((await dawit.get(base(weddingA))).status, 403);
    assert.equal((await dawit.patch(`${base(weddingA)}/${mine.id}`, { name: 'Stolen' })).status, 403);

    const listB = (await dawit.get(base(weddingB))).json;
    assert.deepEqual(listB.custom.map((t: { id: string }) => t.id), [theirs.id]);
    const row = await env.prisma.invitationTemplate.findUniqueOrThrow({ where: { id: mine.id } });
    assert.equal(row.name, 'Garden (custom)');
  });

  it('requires WEDDING_EDIT', async () => {
    // The seeded organizer has no WEDDING_EDIT.
    assert.equal((await organizer.get(base(weddingA))).status, 403);
    assert.equal((await organizer.post(`${base(weddingA)}/${globals[0].id}/customize`, {})).status, 403);
    assert.equal((await organizer.post(`${base(weddingA)}/${globals[0].id}/use`)).status, 403);
    assert.equal((await anonymous.get(base(weddingA))).status, 401);
  });

  it('does not let wedding edits set the template directly', async () => {
    const r = await abebe.patch(`/weddings/${weddingA}`, { invitationTemplateId: globals[2].id });
    assert.equal(r.status, 400);
  });

  it('deletes a wedding’s copies with the wedding', async () => {
    const w = await abebe.post('/weddings', { title: 'Temp', groomName: 'A', brideName: 'B', date: '2027-05-01' });
    assert.equal(w.status, 201, w.text);
    const copy = await copyOf('GARDEN', abebe, w.json.id);
    await env.prisma.wedding.delete({ where: { id: w.json.id } });
    assert.equal(await env.prisma.invitationTemplate.count({ where: { id: copy.id } }), 0);
  });
});
