/** Invitation constants shared by API and web (spec §5.4, §8.1). */

/** Limits enforced by the API and shown in the web app. */
export const INVITATION_LIMITS = {
  /** Largest allowance a single (group) invitation may have. */
  maxAttendees: 100,
  displayName: 160,
  attendeeName: 120,
  personalMessage: 1000,
  /** Guests per bulk-create request. */
  bulkGuests: 500,
  /** Events one invitation can be linked to. */
  events: 50,
} as const;

/**
 * Ways an organizer can share an invitation link. None of them confirms
 * delivery: WedLink only records that the link was shared (spec §14).
 */
export const SHARE_CHANNELS = ['LINK', 'WHATSAPP', 'TELEGRAM'] as const;
export type ShareChannel = (typeof SHARE_CHANNELS)[number];

/** QR code PNG size in pixels (the image is square). */
export const QR_PNG_SIZE = { min: 128, max: 2048, default: 512 } as const;
