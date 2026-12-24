/** RSVP constants shared by API and web (spec §7). */

/** Answers a guest can give. PENDING and CANCELLED are never sent by guests. */
export const RSVP_ANSWERS = ['CONFIRMED', 'DECLINED'] as const;
export type RsvpAnswer = (typeof RSVP_ANSWERS)[number];

export const RSVP_LIMITS = {
  dietaryNotes: 500,
  accessibility: 500,
} as const;

/**
 * Why a guest can no longer answer. Shown on the invitation page and
 * returned by the API when a submission is refused.
 */
export type RsvpClosedReason = 'DEADLINE_PASSED' | 'WEDDING_ENDED';
