import type { TemplateConfig } from '@wedlink/shared';

/**
 * Browser-side API client. All requests go to same-origin /api/* which
 * Next.js rewrites to the NestJS backend, so httpOnly auth cookies are sent
 * automatically.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });

  if (res.status === 429) {
    const retry = res.headers.get('X-Retry-After');
    throw new ApiError(
      429,
      `Too many attempts. Please wait ${retry ? `${retry} seconds` : 'a minute'} and try again.`,
    );
  }

  if (!res.ok) {
    let message = res.statusText;
    try {
      const body = await res.json();
      message = Array.isArray(body.message)
        ? body.message.join(', ')
        : (body.message ?? message);
    } catch {
      /* ignore non-JSON error bodies */
    }
    throw new ApiError(res.status, message);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) }),
  delete: <T = void>(path: string) => request<T>(path, { method: 'DELETE' }),
};

// ── Response types mirrored from the API ──

export interface Me {
  id: string;
  email: string;
  name: string;
  platformRole: 'SUPER_ADMIN' | 'USER';
  createdAt: string;
}

export interface WeddingListItem {
  id: string;
  title: string;
  brideName: string;
  groomName: string;
  date: string;
  status: string;
  createdAt: string;
  owner: { id: string; name: string; email: string };
  _count: {
    guests: number;
    invitations: number;
    events: number;
    albums: number;
  };
}

export interface WeddingList {
  data: WeddingListItem[];
  pagination: { page: number; pageSize: number; total: number; pages: number };
}

export interface SelectorItem {
  id: string;
  title: string;
  brideName: string;
  groomName: string;
  role: string;
}

export interface WeddingDashboard {
  guests: number;
  invitations: number;
  invitesSent: number;
  rsvp: { confirmed: number; declined: number; pending: number };
  events: number;
  publishedAlbums: number;
  media: { approved: number; pending: number };
  checkedIn: number;
  revokedInvitations: number;
}

export interface WeddingEvent {
  id: string;
  weddingId: string;
  name: string;
  description: string | null;
  startsAt: string;
  endsAt: string | null;
  venueName: string | null;
  venueAddress: string | null;
  openToAllGuests: boolean;
  createdAt: string;
  updatedAt: string;
}

export type InvitationStatus = 'DRAFT' | 'PUBLISHED' | 'REVOKED';
export type InvitationType = 'INDIVIDUAL' | 'GROUP';

export interface GuestSummary {
  id: string;
  firstName: string;
  lastName: string | null;
  displayName: string | null;
  phone: string | null;
  email: string | null;
  category: { id: string; name: string } | null;
}

/** An invitation as the API returns it. The raw token is never included. */
export interface Invitation {
  id: string;
  weddingId: string;
  guestId: string;
  type: InvitationType;
  displayName: string;
  maxAttendees: number;
  mainGuestMustAttend: boolean;
  allowDoorAddons: boolean;
  status: InvitationStatus;
  personalMessage: string | null;
  publishedAt: string | null;
  revokedAt: string | null;
  lastSharedAt: string | null;
  shareCount: number;
  createdAt: string;
  updatedAt: string;
  eventIds: string[];
  attendeeNames: string[];
  /** <web origin>/i/<token>; null once revoked. */
  publicUrl: string | null;
  /** Share links; only while published. */
  share: { link: string; whatsapp: string; telegram: string } | null;
  /** The guest's RSVP; null until they answer (or a PENDING placeholder). */
  rsvp: RsvpAnswerView | null;
}

export type RsvpStatus = 'PENDING' | 'CONFIRMED' | 'DECLINED' | 'CANCELLED';
export type RsvpClosedReason = 'DEADLINE_PASSED' | 'WEDDING_ENDED';

export interface RsvpAnswerView {
  status: RsvpStatus;
  confirmedCount: number;
  dietaryNotes: string | null;
  accessibility: string | null;
  respondedAt: string | null;
}

/** GET /public/invitations/:token and POST /public/rsvp/:token (no auth, token only). */
export interface PublicInvitation {
  invitation: {
    displayName: string;
    type: InvitationType;
    maxAttendees: number;
    personalMessage: string | null;
    attendeeNames: string[];
    language: 'EN' | 'AM';
  };
  wedding: {
    title: string;
    groomName: string;
    brideName: string;
    description: string | null;
    /** Calendar date, stored as UTC midnight. */
    date: string;
    startTime: string | null;
    endTime: string | null;
    /** IANA zone every event time is shown in. */
    timeZone: string;
    venueName: string | null;
    venueAddress: string | null;
    mapUrl: string | null;
    contactInfo: string | null;
    theme: string;
    defaultLanguage: 'EN' | 'AM';
  };
  events: {
    name: string;
    description: string | null;
    startsAt: string;
    endsAt: string | null;
    venueName: string | null;
    venueAddress: string | null;
  }[];
  /** The wedding's design (validated config). */
  template: TemplateConfig;
  rsvp: RsvpAnswerView | null;
  rsvpWindow: {
    open: boolean;
    closedReason: RsvpClosedReason | null;
    deadline: string | null;
    required: boolean;
  };
}

/** GET /weddings/:id/rsvp/summary (RSVP_VIEW). Published invitations only. */
export interface RsvpSummary {
  invitations: { published: number; confirmed: number; declined: number; pending: number };
  people: { invited: number; confirmed: number };
  window: {
    open: boolean;
    closedReason: RsvpClosedReason | null;
    deadline: string | null;
    required: boolean;
    timeZone: string;
  };
}

export interface InvitationListRow {
  guest: GuestSummary;
  invitation: Invitation | null;
}

export interface InvitationList {
  data: InvitationListRow[];
  pagination: { page: number; pageSize: number; total: number; pages: number };
  counts: {
    guests: number;
    notInvited: number;
    draft: number;
    published: number;
    revoked: number;
  };
}

/** The caller's verified role and permissions, returned by GET /weddings/:id. */
export interface WeddingAccess {
  role: string;
  permissions: string[];
}

export interface PlatformStats {
  weddings: {
    total: number;
    active: number;
    completed: number;
    archived: number;
    upcoming: number;
  };
  totalUsers: number;
  totalInvitations: number;
  totalCheckIns: number;
  storageBytes: number;
}

// ── Entrance check-in (slice 5) ──

export type CheckinOutcome =
  | 'VALID'
  | 'ADMITTED'
  | 'ALREADY_CHECKED_IN'
  | 'REJECTED_UNKNOWN'
  | 'REJECTED_REVOKED'
  | 'REJECTED_WRONG_WEDDING'
  | 'REJECTED_WRONG_EVENT'
  | 'REJECTED_ALLOWANCE_EXCEEDED';

/** POST .../checkin/verify and .../checkin/admit. Refusals are results, not errors. */
export interface CheckinResult {
  outcome: CheckinOutcome;
  message: string;
  event: { id: string; name: string };
  /** Null for unknown codes and other weddings' invitations. */
  invitation: {
    id: string;
    displayName: string;
    guestName: string;
    category: string | null;
    status: InvitationStatus;
    type: InvitationType;
    maxAttendees: number;
    mainGuestMustAttend: boolean;
    allowDoorAddons: boolean;
    attendees: { id: string; name: string; checkedIn: boolean }[];
    doorNames: string[];
    rsvp: { status: RsvpStatus; confirmedCount: number } | null;
    /** Already admitted to this event. */
    admitted: number;
    remaining: number;
    allowedEvents: string[];
  } | null;
  lastCheckIn: { at: string; staffName: string } | null;
  eventTotals: { admitted: number };
  admittedNow: number;
  /** True when the same requestId was already processed. */
  replayed: boolean;
}

export interface CheckinSearchRow {
  id: string;
  displayName: string;
  guestName: string;
  category: string | null;
  status: InvitationStatus;
  type: InvitationType;
  maxAttendees: number;
  admitted: number;
  invitedToEvent: boolean;
  attendeeNames: string[];
  rsvp: { status: RsvpStatus; confirmedCount: number } | null;
}

export interface CheckinStatus {
  event: { id: string; name: string; startsAt: string };
  admitted: number;
  invitationsCheckedIn: number;
  /** Published invitations admitted to this event. */
  invitations: number;
  seats: number;
  rsvpConfirmed: number;
}

export interface CheckinReport extends CheckinStatus {
  rejections: Partial<Record<string, number>>;
  records: {
    id: string;
    at: string;
    result: string;
    outcome: string;
    invitationId: string;
    displayName: string;
    name: string | null;
    doorAddition: boolean;
    staffName: string;
  }[];
  limited: boolean;
}

// ── Invitation designer (slice 8) ──

export interface InvitationTemplate {
  id: string;
  /** Built-in key; null for a wedding's own copy. */
  key: string | null;
  name: string;
  isGlobal: boolean;
  config: TemplateConfig;
  updatedAt: string;
}

/** GET /weddings/:id/templates (WEDDING_EDIT). */
export interface WeddingTemplates {
  library: InvitationTemplate[];
  custom: InvitationTemplate[];
  /** The design guests see. */
  activeTemplateId: string | null;
}

// ── Guests (slice 2 API, screens added later) ──

export type GuestLanguageCode = 'EN' | 'AM';

export interface Guest {
  id: string;
  weddingId: string;
  firstName: string;
  lastName: string | null;
  displayName: string | null;
  phone: string | null;
  email: string | null;
  language: GuestLanguageCode;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  category: { id: string; name: string } | null;
}

/** A row of GET /weddings/:id/guests. */
export interface GuestListRow extends Guest {
  invitation: {
    id: string;
    status: InvitationStatus;
    type: InvitationType;
    maxAttendees: number;
    rsvp: { status: RsvpStatus; confirmedCount: number } | null;
  } | null;
}

export interface GuestList {
  data: GuestListRow[];
  pagination: { page: number; pageSize: number; total: number; pages: number };
}

export interface GuestCategory {
  id: string;
  name: string;
  guestCount: number;
}

export type ImportField =
  | 'firstName'
  | 'lastName'
  | 'fullName'
  | 'displayName'
  | 'phone'
  | 'email'
  | 'category'
  | 'language'
  | 'notes';

/** POST .../guests/import/parse */
export interface ImportParse {
  fileName: string;
  kind: 'csv' | 'xlsx';
  headers: string[];
  rows: string[][];
  lines: number[];
  suggestedMapping: (ImportField | null)[];
}

export interface ImportRowResult {
  index: number;
  line: number;
  status: 'valid' | 'invalid' | 'duplicate';
  excluded: boolean;
  errors: string[];
  guest: {
    firstName: string | null;
    lastName: string | null;
    displayName: string | null;
    phone: string | null;
    email: string | null;
    category: string | null;
    language: GuestLanguageCode;
    notes: string | null;
  };
  duplicateOf?:
    | { source: 'existing'; field: 'phone' | 'email'; guestId: string; name: string }
    | { source: 'file'; field: 'phone' | 'email'; line: number };
}

/** POST .../guests/import/preview */
export interface ImportPreview {
  rows: ImportRowResult[];
  summary: { total: number; valid: number; invalid: number; duplicates: number; excluded: number };
  newCategories: string[];
}

/** POST .../guests/import */
export interface ImportResult {
  created: number;
  excluded: number;
  invalid: number;
  duplicates: number;
  total: number;
  categoriesCreated: string[];
  skipped: { line: number; status: 'invalid' | 'duplicate'; errors: string[] }[];
}

/** Multipart upload of one file (field "file") to /api<path>. */
export async function uploadFile<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`/api${path}`, { method: 'POST', body: form, credentials: 'include' });
  if (!res.ok) {
    let message = res.status === 413 ? 'The file is too large.' : res.statusText;
    try {
      const body = await res.json();
      message = Array.isArray(body.message) ? body.message.join(', ') : (body.message ?? message);
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, message);
  }
  return res.json() as Promise<T>;
}
