import { randomBytes } from 'crypto';

// Password hashing lives in Better Auth (scrypt). Do not add a second
// password-hashing path here.

/**
 * Generate a URL-safe, cryptographically random opaque token.
 * Used for invitation tokens and public album links.
 */
export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
