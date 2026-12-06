import { describe, expect, it } from 'vitest';
import { isValidEmail, MAX_EMAIL_LENGTH, normalizeEmail, parseEmail } from './email';

describe('normalizeEmail', () => {
  it('trims and lower-cases the whole string', () => {
    expect(normalizeEmail('  Ana@Example.COM ')).toBe('ana@example.com');
  });

  it('keeps Gmail dots and +tags as they are', () => {
    expect(normalizeEmail('A.Na+Booth@Gmail.com')).toBe('a.na+booth@gmail.com');
  });
});

describe('isValidEmail', () => {
  it.each(['ana@example.com', 'a@b.co', 'first.last+tag@uni.example.ac.uk', 'x_y-z@sub.domain.io'])(
    'accepts %s',
    (email) => expect(isValidEmail(email)).toBe(true),
  );

  it.each([
    ['empty', ''],
    ['no @', 'ana.example.com'],
    ['two @', 'ana@b@example.com'],
    ['nothing before @', '@example.com'],
    ['no domain', 'ana@'],
    ['domain without a dot', 'ana@localhost'],
    ['domain starts with a dot', 'ana@.example.com'],
    ['domain ends with a dot', 'ana@example.com.'],
    ['space inside', 'ana smith@example.com'],
    ['tab inside', 'ana\t@example.com'],
  ])('rejects %s', (_label, email) => expect(isValidEmail(email)).toBe(false));

  it('allows 254 characters but not 255', () => {
    const domain = '@example.com';
    const ok = 'a'.repeat(MAX_EMAIL_LENGTH - domain.length) + domain;
    expect(ok).toHaveLength(254);
    expect(isValidEmail(ok)).toBe(true);
    expect(isValidEmail(`a${ok}`)).toBe(false);
  });
});

describe('parseEmail', () => {
  it('normalizes a valid string', () => {
    expect(parseEmail(' Ana@Example.COM')).toBe('ana@example.com');
  });

  it('returns null for missing, non-string or invalid values', () => {
    expect(parseEmail(undefined)).toBeNull();
    expect(parseEmail(42)).toBeNull();
    expect(parseEmail('   ')).toBeNull();
    expect(parseEmail('not-an-email')).toBeNull();
  });
});
