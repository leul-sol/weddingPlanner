# WedLink

A multi-wedding platform for digital invitations, QR-based guest check-in, and
wedding album management. One platform serves many independent weddings with
centralized administration and strict wedding-level data isolation.

> **Status: Foundation handoff.**
> Phase 1 (foundation) is implemented and verified end-to-end against a live
> PostgreSQL database. Phases 2–5 are **wired stub modules**: every route exists
> and is reachable, but unimplemented endpoints return HTTP `501 Not Implemented`
> and carry `TODO` comments pointing to the spec. The receiving team completes
> them following `docs/BUILD-GUIDE.md`.

## For the team receiving this repo — start here

1. **`docs/ARCHITECTURE.md`** — system design, access-control model, the
   isolation invariant, and request-flow + check-in sequence diagrams.
2. **`docs/DATABASE.md`** — ERD and the data model rules.
3. **`CONTRIBUTING.md`** — setup, conventions, and the recipe for turning a
   stub module into a feature.
4. **`docs/BUILD-GUIDE.md`** — the phase-by-phase plan mapping each stub to spec
   sections, acceptance criteria (§18), and the 12 test scenarios (§19).

### What "stub" means here

Phase 1 modules (`weddings`, `admin`) are the **golden path** — fully working
reference implementations. Phases 2–5 modules (`guests`, `invitations`, `rsvp`,
`templates`, `checkin`, `albums`, `reports`) are scaffolded: controllers,
services, DTOs, routing, and guards are in place, but service methods call
`notImplemented()` (returns `501`) and are annotated with `TODO(Phase N, spec §X)`.
This makes the full API surface visible and testable while leaving the business
logic for the team. Infrastructure services (`storage`, `notifications`) ship a
clearly labeled **mock** that must be replaced before those features are real.

---

## Architecture

| Layer    | Technology |
|----------|------------|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS |
| Backend  | NestJS 10, TypeScript, REST API |
| Database | PostgreSQL 16 + Prisma ORM (versioned migrations) |
| Storage  | S3-compatible object storage (SeaweedFS in dev) — *wired in Phase 4* |
| Auth     | Better Auth: database-backed sessions, scrypt password hashing, rate limiting |

Monorepo managed with pnpm workspaces + Turborepo:

```
apps/
  api/        NestJS backend (auth, RBAC, weddings, admin)
  web/        Next.js frontend
packages/
  shared/     Shared roles, permissions, and domain enums (single source of truth)
```

### The core principle: wedding isolation

Every wedding-owned record carries a `weddingId`. The backend **never trusts a
`weddingId` supplied by the client**. For any wedding-scoped request, the
`WeddingAccessGuard` loads the authenticated user's `WeddingMembership` from the
database and verifies access server-side. A wedding owner cannot read another
wedding's data by changing an ID in a URL — this is enforced and tested.

### Access-control model

- **Platform roles** (on the user account): `SUPER_ADMIN`, `USER`.
- **Wedding roles** (per membership): `OWNER`, `ORGANIZER`, `ENTRANCE_STAFF`,
  `PHOTOGRAPHER`.
- **Fine-grained permissions** per membership. An `OWNER` implicitly holds all
  permissions; other roles hold only what the owner explicitly grants. Nothing
  is auto-granted.
- **Guests** access invitations through unguessable opaque tokens, no account
  required.

---

## Local development

### Prerequisites

- Node.js 22.18+ (24 recommended; see `.nvmrc`)
- pnpm 9+ (`corepack enable`, or install from https://pnpm.io)
- Docker Desktop (for PostgreSQL, Redis, and SeaweedFS as local S3)

### 1. Install dependencies

```bash
pnpm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

The defaults work out of the box for local development. Host ports are shifted
to an uncommon range (Postgres `55432`, Redis `56379`, S3 `59000`) to
avoid clashing with any existing local services. Change them in `.env` if
needed.

> Replace `BETTER_AUTH_SECRET` with a strong random value for any shared or
> production environment.

### 3. Start infrastructure

```bash
pnpm db:up        # starts postgres, redis, and s3 (SeaweedFS) via docker compose
```

> Local S3 uses SeaweedFS, not MinIO. MinIO's Docker images are no longer
> published, so `minio/minio` cannot be pulled. SeaweedFS speaks the same S3 API.
> Its dev credentials are in `docker/seaweedfs/s3.json` and must match the
> `S3_ACCESS_KEY` / `S3_SECRET_KEY` values in `.env`.

### 4. Apply migrations and seed sample data

```bash
pnpm db:migrate   # applies Prisma migrations
pnpm db:seed      # loads three sample weddings + accounts
```

### 5. Run the apps

In two terminals (or use `pnpm dev` from the root to run both via Turborepo):

```bash
pnpm --filter @wedlink/api dev     # http://127.0.0.1:4100/api (loopback only)
pnpm --filter @wedlink/web dev     # http://localhost:3000
```

Open http://localhost:3000.

### 6. Run the tests

```bash
pnpm test         # builds the API, then runs the end-to-end tests
```

The tests start the real API on port 4199 against a separate `wedlink_test`
database (created automatically), so your development data is never touched.
Docker must be running.

### Sample accounts (development only)

| Role             | Email                   | Password      |
|------------------|-------------------------|---------------|
| Super Admin      | admin@wedlink.dev       | admin1234     |
| Owner (Abebe&Hana) | abebe@wedlink.dev     | password123   |
| Owner (Dawit&Selam) | dawit@wedlink.dev    | password123   |
| Owner (Michael&Sara) | michael@wedlink.dev | password123   |
| Organizer        | organizer@wedlink.dev   | password123   |

These credentials are for local development only. Never use them elsewhere.

---

## API (Phase 1)

Base URL: `http://localhost:3000/api`. The web app proxies these calls to the
API, which listens on `127.0.0.1:4100` only. Auth routes are served by Better
Auth and must send an `Origin` header listed in `CORS_ORIGIN`.

| Method | Path | Description | Access |
|--------|------|-------------|--------|
| POST | `/auth/sign-up/email` | Create account (does not sign in) | Public, 3/min per IP |
| POST | `/auth/sign-in/email` | Sign in (sets session cookie) | Public, 5/min per IP |
| GET  | `/auth/get-session` | Current session (extends it after 1 day of use) | Cookie |
| POST | `/auth/sign-out` | Sign out (deletes the session) | Cookie |
| GET  | `/me` | Current user profile | Authenticated |
| POST | `/weddings` | Create a wedding (creator becomes owner) | Authenticated |
| GET  | `/weddings` | List weddings you can manage | Authenticated |
| GET  | `/weddings/selector/mine` | Compact list for the wedding selector | Authenticated |
| GET  | `/weddings/:weddingId` | Wedding details | Member of wedding |
| GET  | `/weddings/:weddingId/dashboard` | Live dashboard counts | Member of wedding |
| PATCH | `/weddings/:weddingId` | Update wedding | `WEDDING_EDIT` |
| PATCH | `/weddings/:weddingId/status` | Change status | `WEDDING_EDIT` |
| GET  | `/weddings/:weddingId/events` | List events (by start time) | Member of wedding |
| GET  | `/weddings/:weddingId/events/:eventId` | Event details | Member of wedding |
| POST | `/weddings/:weddingId/events` | Create event (end must be after start) | `EVENTS_MANAGE` |
| PATCH | `/weddings/:weddingId/events/:eventId` | Update event | `EVENTS_MANAGE` |
| DELETE | `/weddings/:weddingId/events/:eventId` | Delete event (409 once it has check-ins) | `EVENTS_MANAGE` |
| GET  | `/weddings/:weddingId/invitations` | Guests with their invitation; `status` (NONE/DRAFT/PUBLISHED/REVOKED), `search`, paging, counts | `INVITES_MANAGE` |
| POST | `/weddings/:weddingId/invitations` | Create a DRAFT invitation for a guest (one per guest) | `INVITES_MANAGE` |
| POST | `/weddings/:weddingId/invitations/bulk` | Create drafts for selected guests; already-invited guests are skipped | `INVITES_MANAGE` |
| GET/PATCH | `/weddings/:weddingId/invitations/:id` | Read / edit type, allowance, names, events (revoked: 409) | `INVITES_MANAGE` |
| POST | `/weddings/:weddingId/invitations/:id/publish` · `/unpublish` | DRAFT ⇄ PUBLISHED (revoked: 409) | `INVITES_MANAGE` |
| POST | `/weddings/:weddingId/invitations/:id/revoke` · `/regenerate-token` | Revoke for good / replace the link token | `INVITES_REVOKE` |
| POST | `/weddings/:weddingId/invitations/:id/share` | Record a share (`LINK`/`WHATSAPP`/`TELEGRAM`); never marked delivered | `INVITES_SEND` |
| GET  | `/weddings/:weddingId/invitations/:id/qr.png` · `qr.svg` | QR of `<PUBLIC_WEB_URL>/i/<token>`, generated per request; `size`, `download=1` | `INVITES_MANAGE` |
| GET  | `/weddings/:weddingId/rsvp/summary` | RSVP counts (invitations and people) for published invitations, deadline state | `RSVP_VIEW` |
| GET  | `/public/invitations/:token` | Guest invitation page data: safe fields only, published invitations only; same 404 for every invalid link | Token only |
| POST | `/public/rsvp/:token` | Guest RSVP `{status: CONFIRMED\|DECLINED, confirmedCount, dietaryNotes?, accessibility?}`; count ≤ allowance; 409 after the deadline or once the wedding is COMPLETED | Token only |
| POST | `/weddings/:weddingId/events/:eventId/checkin/verify` | Preview a scan `{code}` (QR URL or bare token) or a search pick `{invitationId}`; writes nothing | `CHECKIN_SCAN` |
| POST | `/weddings/:weddingId/events/:eventId/checkin/admit` | Admit `{code\|invitationId, count, names?, mainGuestPresent?, requestId?}`; row-locked, never exceeds the allowance for that event; same `requestId` = same result | `CHECKIN_SCAN` |
| GET  | `/weddings/:weddingId/events/:eventId/checkin/search?q=` | Manual search of this wedding's invitations (name, listed attendee, phone) | `CHECKIN_SCAN` |
| GET  | `/weddings/:weddingId/events/:eventId/checkin/status` | Live figures: checked in, expected seats, RSVP confirmed | `CHECKIN_SCAN` |
| GET  | `/weddings/:weddingId/events/:eventId/checkin/report` | Attendance trail (latest 500 records, rejections by type) | `REPORTS_VIEW` |
| GET  | `/templates` | Built-in template library (read-only) | Authenticated |
| GET  | `/weddings/:weddingId/templates` | Library + this wedding's own designs + the one guests see | `WEDDING_EDIT` |
| POST | `/weddings/:weddingId/templates/:templateId/customize` | Copy a library design (or own design) into this wedding; max 20 per wedding | `WEDDING_EDIT` |
| PATCH/DELETE | `/weddings/:weddingId/templates/:templateId` | Edit `{name, config}` / delete one of this wedding's designs (library: 404) | `WEDDING_EDIT` |
| POST | `/weddings/:weddingId/templates/:templateId/use` | Make a library or own design the one guests see | `WEDDING_EDIT` |
| GET  | `/admin/stats` | Platform-wide statistics | `SUPER_ADMIN` |

All dashboard and stats figures are computed from real database records.

**Invitation designs.** A template config is data only: a layout from a
fixed list, five `#RRGGBB` colours, fonts from a fixed list, and plain-text
wording in English and Amharic (`{guest}`, `{groom}`, `{bride}` are filled
in). It is validated by `validateTemplateConfig()` in `@wedlink/shared` and
rendered as text, so a template cannot inject HTML or CSS. The library lives
in code (`BUILT_IN_TEMPLATES`) and is written to the database by key on API
start. Guests see the page in their own language (`Guest.language`) with a
switch; Amharic dates use the Ethiopian calendar with the Gregorian date
alongside.

**Check-in results.** `verify` and `admit` answer 200 with an `outcome`:
`VALID`, `ADMITTED`, `ALREADY_CHECKED_IN`, or `REJECTED_UNKNOWN` /
`_REVOKED` (also drafts) / `_WRONG_WEDDING` / `_WRONG_EVENT` /
`_ALLOWANCE_EXCEEDED`. 4xx means the request itself was wrong. Every refused
admit on this wedding's invitations is stored as a `CheckInRecord`; unknown
codes and other weddings' codes are not stored and reveal nothing.

**Times.** Event times and the RSVP deadline are stored as instants. A value
sent without `Z` or an offset (`2027-01-15T16:00`) is read in the wedding's
`timeZone` (IANA name, validated), and the web app shows every event time in
that zone, never the browser's. `Wedding.date` is a calendar date (UTC
midnight) and is always formatted in UTC.

### Stub endpoints (Phase 2–5, return `501` until implemented)

These routes exist, are guarded, and are reachable — their logic is a TODO.

| Area | Example routes |
|------|----------------|
| Guests | `/weddings/:id/guests` (CRUD), `/guests/import`, `/guests/export` |
| Albums/Media | `/weddings/:id/albums` (+ media moderation), public `/public/albums/:token` |
| Reports | `/weddings/:id/reports/{guests,attendance,rsvp,export}` |

---

## Security notes

- Authentication uses [Better Auth](https://better-auth.com), configured in
  `apps/api/src/auth/auth.ts`. Passwords are hashed with scrypt.
- Sessions live in Postgres and every request checks them there, so signing out
  or deactivating a user takes effect immediately. A session lasts 7 days and is
  extended after each day of use.
- The session cookie is httpOnly and SameSite=Lax, and Secure in production.
  Sign-in requests from origins not listed in `CORS_ORIGIN` are refused.
- Rate limits: 5 sign-ins and 3 sign-ups per minute per IP, stored in Postgres.
  `TRUST_PROXY` must stay `false` unless a reverse proxy in front of Next.js
  overwrites `X-Forwarded-For`. Otherwise attackers could fake their IP.
- Sign-up never makes a user `SUPER_ADMIN`, and its response is the same
  whether or not the email is already registered.
- The API listens on `127.0.0.1` and is reached only through the Next.js proxy.
- Not built yet: password reset and email verification (they need a real email
  provider), and two-factor login.
- Every wedding-scoped request is authorized against a database-backed
  membership — client-supplied IDs are never trusted.
- Server-side request validation via `class-validator` DTOs with a global
  whitelisting validation pipe.
- `.env` is git-ignored; only `.env.example` (no real secrets) is committed.

---

## Roadmap

Phase 1 is implemented. Phases 2–5 are **wired stub modules** (routes live,
logic TODO). Full detail in `docs/BUILD-GUIDE.md`.

- **Phase 1 — Foundation** ✅ monorepo, schema, auth, RBAC, multi-wedding
  isolation, wedding CRUD, dashboards.
- **Phase 2 — Invitations & Guests** 🔲 guest management, Excel import,
  invitation designer, templates, QR generation, RSVP.
- **Phase 3 — Check-in** 🔲 QR scanner, concurrency-safe check-in, event-specific
  access, attendance reports.
- **Phase 4 — Albums** 🔲 media storage (S3), uploads, privacy, guest
  uploads, moderation.
- **Phase 5 — Production readiness** 🔲 automated test suite, performance,
  logging, backups, deployment docs.

### Not yet implemented (do not assume these work)

Stub endpoints return `501`. The following are explicitly **not** functional
yet and must not be presented as working:

- The camera scanner (`/dashboard/weddings/:id/checkin`) needs HTTPS (or
  localhost): browsers block the camera on plain HTTP. Manual search and
  handheld scanners work either way. Staff are not yet limited to specific
  events (slice 6).
- Designs apply per wedding; `Invitation.templateId` (a per-invitation
  design) exists in the schema but is not used. Server error messages on the
  guest page are English. The Amharic interface text
  (`packages/shared/src/guest-strings.ts` and the template wording) should be
  reviewed by a native speaker. Organizers can set the RSVP deadline through
  the API (`PATCH /weddings/:id`) but not yet in the web app.
- Album/media upload and object storage — `storage` ships a **mock** that
  returns fake `mock://` URLs and stores no bytes.
- Email/SMS/WhatsApp delivery — `notifications` runs in **mock mode** when
  provider credentials are absent and records `deliveryStatus = 'MOCK'`.
- Tests for Phases 2–5 (the existing suite covers auth and wedding isolation).
