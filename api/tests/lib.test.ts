import { registerSchema, utf8ByteLength } from '@book-library/shared';
import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor } from '../src/lib/cursor.js';
import { AppError } from '../src/lib/errors.js';
import { nameKey, normaliseName, toPrefixTsQuery } from '../src/lib/text.js';

describe('toPrefixTsQuery', () => {
  it('requires every word and lets the last one be incomplete', () => {
    expect(toPrefixTsQuery('Harry Pot')).toBe('harry & pot:*');
    expect(toPrefixTsQuery('dune')).toBe('dune:*');
  });

  it('drops every character that has meaning in tsquery syntax', () => {
    expect(toPrefixTsQuery("o'brien & (co) | !x:*")).toBe('o & brien & co & x:*');
  });

  it('keeps non-English letters', () => {
    expect(toPrefixTsQuery('Kakuzō')).toBe('kakuzō:*');
  });

  it('returns null when nothing is searchable', () => {
    expect(toPrefixTsQuery('  &|! ')).toBeNull();
  });
});

describe('author name normalisation', () => {
  it('collapses whitespace and compares without case', () => {
    expect(normaliseName('  Ursula  K.\tLe Guin ')).toBe('Ursula K. Le Guin');
    expect(nameKey('URSULA K.  LE GUIN')).toBe(nameKey('ursula k. le guin'));
  });
});

describe('cursor', () => {
  it('round-trips an offset and starts at zero without a cursor', () => {
    expect(decodeCursor(encodeCursor(48))).toBe(48);
    expect(decodeCursor(undefined)).toBe(0);
  });

  it('rejects anything it did not produce', () => {
    for (const cursor of ['garbage', encodeCursor(-1), encodeCursor(1.5), encodeCursor(1e9)]) {
      expect(() => decodeCursor(cursor)).toThrow(AppError);
    }
  });
});

describe('password length', () => {
  it('counts bytes the way bcrypt does', () => {
    expect(utf8ByteLength('abc')).toBe(3);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('€')).toBe(3);
    expect(utf8ByteLength('🔒')).toBe(4);
  });

  it('accepts exactly 72 bytes and rejects 73', () => {
    const base = { email: 'a@example.com', firstName: 'A' };
    expect(registerSchema.safeParse({ ...base, password: 'a'.repeat(72) }).success).toBe(true);
    expect(registerSchema.safeParse({ ...base, password: 'a'.repeat(73) }).success).toBe(false);
  });
});
