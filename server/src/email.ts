// Owner: S3 server. Email rules for contract v3 (one run per email per event).
// Kept simple on purpose: Gmail dots and +tags are NOT folded, so "a.b@gmail.com" and
// "ab@gmail.com" count as two emails. Pure functions, no I/O.

/** Longest email we accept (the usual limit for an address). */
export const MAX_EMAIL_LENGTH = 254;

/** Trims spaces around the email and lower-cases the whole string. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Checks a normalized email: at most 254 characters, no whitespace, exactly one '@', something
 * before it, and a domain after it that contains a dot and does not start or end with one.
 */
export function isValidEmail(email: string): boolean {
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH) return false;
  if (/\s/.test(email)) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts as [string, string];
  if (local.length === 0) return false;
  return domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.');
}

/** normalizeEmail + isValidEmail for an unknown request value: the email, or null if invalid. */
export function parseEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = normalizeEmail(value);
  return isValidEmail(email) ? email : null;
}
