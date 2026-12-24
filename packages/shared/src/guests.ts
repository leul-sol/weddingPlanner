/** Guest management constants shared by API and web (spec §6). */

/** Categories every new wedding starts with. Couples can rename or delete them. */
export const DEFAULT_GUEST_CATEGORIES = ['Family', 'Friends', 'Colleagues', 'VIP'] as const;

/**
 * Guest fields a spreadsheet column can be mapped to during import.
 * `fullName` is split into first name (first word) and last name (the rest).
 */
export const GUEST_IMPORT_FIELDS = [
  'firstName',
  'lastName',
  'fullName',
  'displayName',
  'phone',
  'email',
  'category',
  'language',
  'notes',
] as const;

export type GuestImportField = (typeof GUEST_IMPORT_FIELDS)[number];

export const GUEST_IMPORT_FIELD_LABELS: Record<GuestImportField, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  fullName: 'Full name (split into first + last)',
  displayName: 'Display name',
  phone: 'Phone',
  email: 'Email',
  category: 'Category',
  language: 'Language',
  notes: 'Notes',
};

/** Upload limits, enforced by the API and shown in the web app. */
export const GUEST_IMPORT_LIMITS = {
  maxFileBytes: 2 * 1024 * 1024,
  maxRows: 2000,
  maxColumns: 50,
  extensions: ['.csv', '.xlsx'],
} as const;

/** Field length limits, enforced by the API and used by the web forms. */
export const GUEST_FIELD_MAX = {
  firstName: 80,
  lastName: 80,
  displayName: 160,
  phone: 32,
  email: 254,
  notes: 1000,
  categoryName: 60,
} as const;
