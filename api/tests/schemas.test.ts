import {
  authorListQuerySchema,
  bookInputSchema,
  bookListQuerySchema,
  LIMITS,
  loginSchema,
  registerSchema,
  replyInputSchema,
  reviewInputSchema,
  reviewListQuerySchema,
  utf8ByteLength,
} from '@book-library/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

/**
 * Pure tests of the shared request schemas: no HTTP and no database. The web
 * app's forms use the same schemas, so a boundary that is wrong here is wrong
 * on both sides at once.
 */

const GENRE_ID = '3f2c1a9e-8b7d-4c6a-9e5f-1a2b3c4d5e6f';

/** Dot paths of the fields a schema objects to, in order. */
function rejectedPaths(schema: z.ZodType, input: unknown): string[] {
  const result = schema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
}

const accepts = (schema: z.ZodType, input: unknown) => schema.safeParse(input).success;

const book = (overrides: Record<string, unknown> = {}) => ({
  title: 'Dune',
  authors: ['Frank Herbert'],
  genreIds: [GENRE_ID],
  ...overrides,
});

describe('registerSchema', () => {
  const valid = { email: 'reader@example.com', password: 'long-enough', firstName: 'Reader' };

  it('normalises email and names and leaves the password alone', () => {
    const parsed = registerSchema.parse({
      email: '  Reader@Example.COM ',
      password: '  spaced out  ',
      firstName: '  Jose\u0301-Luis  ',
      lastName: '  de   la Cruz  ',
    });

    expect(parsed).toEqual({
      email: 'reader@example.com',
      password: '  spaced out  ',
      firstName: 'José-Luis',
      lastName: 'de la Cruz',
    });
  });

  it('accepts an email of exactly 254 characters and rejects 255', () => {
    const emailOfLength = (length: number) =>
      `${'a'.repeat(length - '@example.com'.length)}@example.com`;

    expect(emailOfLength(LIMITS.email.max)).toHaveLength(254);
    expect(accepts(registerSchema, { ...valid, email: emailOfLength(254) })).toBe(true);
    expect(rejectedPaths(registerSchema, { ...valid, email: emailOfLength(255) })).toEqual([
      'email',
    ]);
  });

  it('rejects things that only look like an email', () => {
    for (const email of ['', 'reader', 'reader@', '@example.com', 'a b@example.com', 'a@b']) {
      expect(rejectedPaths(registerSchema, { ...valid, email }), email).toEqual(['email']);
    }
  });

  it('accepts a password of 8 characters and rejects 7', () => {
    expect(accepts(registerSchema, { ...valid, password: 'a'.repeat(LIMITS.password.min) })).toBe(
      true,
    );
    expect(rejectedPaths(registerSchema, { ...valid, password: 'a'.repeat(7) })).toEqual([
      'password',
    ]);
  });

  it('measures the upper password limit in bytes, so 18 emoji fit and 19 do not', () => {
    // Each emoji is 4 bytes in UTF-8: 18 are exactly the 72 bytes bcrypt reads.
    expect(accepts(registerSchema, { ...valid, password: '🔒'.repeat(18) })).toBe(true);
    expect(rejectedPaths(registerSchema, { ...valid, password: '🔒'.repeat(19) })).toEqual([
      'password',
    ]);
  });

  it('requires the first name and treats a blank last name as omitted', () => {
    for (const blank of [undefined, '', '   ']) {
      expect(rejectedPaths(registerSchema, { ...valid, firstName: blank })).toEqual(['firstName']);
      expect(registerSchema.parse({ ...valid, lastName: blank }).lastName).toBeUndefined();
    }
  });

  it.each(['firstName', 'lastName'] as const)(
    'validates the length and characters of %s',
    (key) => {
      for (const name of [
        '王',
        'عَلِيّ',
        'Anne-Marie',
        "O'Neill",
        'D’Angelo',
        'n'.repeat(LIMITS.userName.max),
      ]) {
        expect(accepts(registerSchema, { ...valid, [key]: name }), name).toBe(true);
      }
      for (const name of ['n'.repeat(81), 'Jane2', '📚', '-Lee', "O''Neil", 'Ali-', 'A\nB', null]) {
        expect(rejectedPaths(registerSchema, { ...valid, [key]: name }), String(name)).toEqual([
          key,
        ]);
      }
    },
  );

  it('refuses fields it does not know, so a request cannot smuggle in a role or an id', () => {
    expect(accepts(registerSchema, { ...valid, role: 'ADMIN' })).toBe(false);
    expect(accepts(registerSchema, { ...valid, id: GENRE_ID })).toBe(false);
  });

  it('refuses values of the wrong type instead of converting them', () => {
    expect(rejectedPaths(registerSchema, { ...valid, password: 12345678 })).toEqual(['password']);
    expect(rejectedPaths(registerSchema, { ...valid, firstName: ['Reader'] })).toEqual([
      'firstName',
    ]);
    expect(accepts(registerSchema, null)).toBe(false);
    expect(accepts(registerSchema, [valid])).toBe(false);
  });
});

describe('loginSchema', () => {
  it('normalises the email the same way registration does', () => {
    expect(loginSchema.parse({ email: ' Reader@Example.com ', password: 'x' }).email).toBe(
      'reader@example.com',
    );
  });

  it('does not apply the password policy, so a short or very long password is just a wrong one', () => {
    expect(accepts(loginSchema, { email: 'reader@example.com', password: 'x' })).toBe(true);
    expect(accepts(loginSchema, { email: 'reader@example.com', password: 'x'.repeat(500) })).toBe(
      true,
    );
  });

  it('requires both fields', () => {
    expect(rejectedPaths(loginSchema, { email: 'reader@example.com', password: '' })).toEqual([
      'password',
    ]);
    expect(rejectedPaths(loginSchema, {}).sort()).toEqual(['email', 'password']);
  });
});

describe('bookInputSchema', () => {
  it('accepts the smallest valid book and leaves optional fields undefined', () => {
    expect(bookInputSchema.parse(book())).toEqual(book());
  });

  it('trims the title and every author name', () => {
    const parsed = bookInputSchema.parse(book({ title: '  Dune  ', authors: [' Frank Herbert '] }));

    expect(parsed.title).toBe('Dune');
    expect(parsed.authors).toEqual(['Frank Herbert']);
  });

  it('accepts a title of 200 characters and rejects 201, counting after trimming', () => {
    const atLimit = 't'.repeat(LIMITS.title.max);

    expect(accepts(bookInputSchema, book({ title: atLimit }))).toBe(true);
    expect(accepts(bookInputSchema, book({ title: `  ${atLimit}  ` }))).toBe(true);
    expect(rejectedPaths(bookInputSchema, book({ title: `${atLimit}t` }))).toEqual(['title']);
    expect(rejectedPaths(bookInputSchema, book({ title: '   ' }))).toEqual(['title']);
  });

  it('accepts a description of 5000 characters and rejects 5001', () => {
    expect(accepts(bookInputSchema, book({ description: 'd'.repeat(5000) }))).toBe(true);
    expect(rejectedPaths(bookInputSchema, book({ description: 'd'.repeat(5001) }))).toEqual([
      'description',
    ]);
  });

  it('accepts a cover URL of 500 characters and rejects 501', () => {
    const urlOfLength = (length: number) =>
      `https://example.com/${'c'.repeat(length - 'https://example.com/'.length)}`;

    expect(urlOfLength(LIMITS.coverUrl.max)).toHaveLength(500);
    expect(accepts(bookInputSchema, book({ coverUrl: urlOfLength(500) }))).toBe(true);
    expect(rejectedPaths(bookInputSchema, book({ coverUrl: urlOfLength(501) }))).toEqual([
      'coverUrl',
    ]);
  });

  it('accepts only http and https cover URLs, or an empty value meaning no cover', () => {
    for (const coverUrl of ['https://example.com/a.jpg', 'http://example.com/a.jpg', '', null]) {
      expect(accepts(bookInputSchema, book({ coverUrl })), String(coverUrl)).toBe(true);
    }
    for (const coverUrl of [
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'ftp://example.com/a.jpg',
      'file:///etc/passwd',
      '//example.com/a.jpg',
      '/covers/a.jpg',
      'example.com/a.jpg',
      'https://',
    ]) {
      expect(rejectedPaths(bookInputSchema, book({ coverUrl })), coverUrl).toEqual(['coverUrl']);
    }
  });

  it('accepts years 1 and 2100 and rejects 0, 2101, fractions and numeric strings', () => {
    expect(accepts(bookInputSchema, book({ publishedYear: LIMITS.publishedYear.min }))).toBe(true);
    expect(accepts(bookInputSchema, book({ publishedYear: LIMITS.publishedYear.max }))).toBe(true);
    expect(accepts(bookInputSchema, book({ publishedYear: null }))).toBe(true);
    for (const publishedYear of [0, -44, 2101, 1999.5, '1999', Number.NaN, Infinity]) {
      expect(
        rejectedPaths(bookInputSchema, book({ publishedYear })),
        String(publishedYear),
      ).toEqual(['publishedYear']);
    }
  });

  it('accepts 1 to 10 authors and rejects none or 11', () => {
    const authors = (count: number) => Array.from({ length: count }, (_, i) => `Author ${i}`);

    expect(accepts(bookInputSchema, book({ authors: authors(10) }))).toBe(true);
    expect(rejectedPaths(bookInputSchema, book({ authors: [] }))).toEqual(['authors']);
    expect(rejectedPaths(bookInputSchema, book({ authors: authors(11) }))).toEqual(['authors']);
  });

  it('accepts an author name of 120 characters and points at the one that is too long or blank', () => {
    const atLimit = 'a'.repeat(LIMITS.authorName.max);

    expect(accepts(bookInputSchema, book({ authors: [atLimit] }))).toBe(true);
    expect(rejectedPaths(bookInputSchema, book({ authors: ['Fine', `${atLimit}a`, ' '] }))).toEqual(
      ['authors.1', 'authors.2'],
    );
  });

  it('accepts 1 to 5 genres and rejects none, 6, or an id that is not a UUID', () => {
    const ids = (count: number) =>
      Array.from({ length: count }, (_, i) => `3f2c1a9e-8b7d-4c6a-9e5f-1a2b3c4d5e6${i}`);

    expect(accepts(bookInputSchema, book({ genreIds: ids(5) }))).toBe(true);
    expect(rejectedPaths(bookInputSchema, book({ genreIds: [] }))).toEqual(['genreIds']);
    expect(rejectedPaths(bookInputSchema, book({ genreIds: ids(6) }))).toEqual(['genreIds']);
    expect(rejectedPaths(bookInputSchema, book({ genreIds: [GENRE_ID, 'fantasy'] }))).toEqual([
      'genreIds.1',
    ]);
  });

  it('refuses server-owned fields', () => {
    for (const extra of ['id', 'createdById', 'createdAt', 'isFavourite', 'averageRating']) {
      expect(accepts(bookInputSchema, book({ [extra]: 'x' })), extra).toBe(false);
    }
  });
});

describe('bookListQuerySchema', () => {
  it('applies the default page size when nothing is given', () => {
    expect(bookListQuerySchema.parse({})).toEqual({ limit: LIMITS.pageSize.default });
  });

  it('coerces the strings of a query string into numbers and booleans', () => {
    const parsed = bookListQuerySchema.parse({
      yearFrom: '1900',
      yearTo: '2000',
      limit: '5',
      mine: 'true',
      favourites: 'false',
    });

    expect(parsed).toEqual({
      yearFrom: 1900,
      yearTo: 2000,
      limit: 5,
      mine: true,
      favourites: false,
    });
  });

  it('accepts page sizes 1 and 60 and rejects 0, 61 and fractions', () => {
    expect(accepts(bookListQuerySchema, { limit: String(LIMITS.pageSize.min) })).toBe(true);
    expect(accepts(bookListQuerySchema, { limit: String(LIMITS.pageSize.max) })).toBe(true);
    for (const limit of ['0', '61', '-1', '2.5', 'ten', '']) {
      expect(rejectedPaths(bookListQuerySchema, { limit }), limit).toEqual(['limit']);
    }
  });

  it('accepts a search of 100 characters and rejects 101', () => {
    expect(accepts(bookListQuerySchema, { q: 'q'.repeat(LIMITS.searchQuery.max) })).toBe(true);
    expect(rejectedPaths(bookListQuerySchema, { q: 'q'.repeat(101) })).toEqual(['q']);
  });

  it('accepts years 1 and 2100 in the range filters and rejects 0, 2101 and words', () => {
    expect(accepts(bookListQuerySchema, { yearFrom: '1', yearTo: '2100' })).toBe(true);
    expect(rejectedPaths(bookListQuerySchema, { yearFrom: '0' })).toEqual(['yearFrom']);
    expect(rejectedPaths(bookListQuerySchema, { yearTo: '2101' })).toEqual(['yearTo']);
    expect(rejectedPaths(bookListQuerySchema, { yearFrom: 'old' })).toEqual(['yearFrom']);
    expect(rejectedPaths(bookListQuerySchema, { yearTo: '1999.5' })).toEqual(['yearTo']);
  });

  it('splits genres on commas, lower-cases them and drops empty entries', () => {
    expect(bookListQuerySchema.parse({ genres: ' Fantasy, ,HORROR,,' }).genres).toEqual([
      'fantasy',
      'horror',
    ]);
    expect(bookListQuerySchema.parse({ genres: '' }).genres).toEqual([]);
  });

  it('accepts only the literal words true and false for the personal filters', () => {
    for (const value of ['1', 'yes', 'TRUE', '']) {
      expect(rejectedPaths(bookListQuerySchema, { mine: value }), value).toEqual(['mine']);
      expect(rejectedPaths(bookListQuerySchema, { favourites: value }), value).toEqual([
        'favourites',
      ]);
    }
  });

  it('accepts only the documented sort names', () => {
    for (const sort of ['relevance', 'newest', 'title', 'year', 'rating']) {
      expect(accepts(bookListQuerySchema, { sort }), sort).toBe(true);
    }
    expect(rejectedPaths(bookListQuerySchema, { sort: 'title; DROP TABLE books' })).toEqual([
      'sort',
    ]);
    expect(rejectedPaths(bookListQuerySchema, { sort: 'TITLE' })).toEqual(['sort']);
  });

  it('rejects a repeated parameter, which arrives as an array', () => {
    expect(rejectedPaths(bookListQuerySchema, { q: ['a', 'b'] })).toEqual(['q']);
    expect(rejectedPaths(bookListQuerySchema, { limit: ['1', '2'] })).toEqual(['limit']);
  });

  it('bounds the cursor length and requires authorId to be a UUID', () => {
    expect(accepts(bookListQuerySchema, { cursor: 'c'.repeat(200) })).toBe(true);
    expect(rejectedPaths(bookListQuerySchema, { cursor: 'c'.repeat(201) })).toEqual(['cursor']);
    expect(rejectedPaths(bookListQuerySchema, { cursor: '' })).toEqual(['cursor']);
    expect(rejectedPaths(bookListQuerySchema, { authorId: "1' OR '1'='1" })).toEqual(['authorId']);
  });
});

describe('reviewInputSchema and replyInputSchema', () => {
  it('accepts whole ratings from 1 to 5 and nothing else', () => {
    for (const rating of [1, 2, 3, 4, 5]) {
      expect(accepts(reviewInputSchema, { rating }), String(rating)).toBe(true);
    }
    for (const rating of [0, 6, -1, 4.5, '5', null, undefined]) {
      expect(rejectedPaths(reviewInputSchema, { rating }), String(rating)).toEqual(['rating']);
    }
  });

  it('accepts a review of 2000 characters and rejects 2001', () => {
    expect(accepts(reviewInputSchema, { rating: 3, body: 'r'.repeat(LIMITS.reviewBody.max) })).toBe(
      true,
    );
    expect(rejectedPaths(reviewInputSchema, { rating: 3, body: 'r'.repeat(2001) })).toEqual([
      'body',
    ]);
  });

  it('accepts a reply of 1000 characters and rejects 1001 or only spaces', () => {
    expect(accepts(replyInputSchema, { body: 'r'.repeat(LIMITS.replyBody.max) })).toBe(true);
    expect(rejectedPaths(replyInputSchema, { body: 'r'.repeat(1001) })).toEqual(['body']);
    expect(rejectedPaths(replyInputSchema, { body: ' \n\t ' })).toEqual(['body']);
    expect(rejectedPaths(replyInputSchema, {})).toEqual(['body']);
  });

  it('refuses a reply that tries to name its own author or review', () => {
    expect(accepts(replyInputSchema, { body: 'Agreed', userId: GENRE_ID })).toBe(false);
    expect(accepts(reviewInputSchema, { rating: 5, userId: GENRE_ID })).toBe(false);
  });
});

describe('reviewListQuerySchema and authorListQuerySchema', () => {
  it('pages reviews 10 at a time by default, at most 50', () => {
    expect(reviewListQuerySchema.parse({})).toEqual({ limit: 10 });
    expect(accepts(reviewListQuerySchema, { limit: '50' })).toBe(true);
    expect(rejectedPaths(reviewListQuerySchema, { limit: '51' })).toEqual(['limit']);
    expect(rejectedPaths(reviewListQuerySchema, { limit: '0' })).toEqual(['limit']);
  });

  it('suggests 10 authors by default, at most 50, for a query of at most 120 characters', () => {
    expect(authorListQuerySchema.parse({})).toEqual({ limit: LIMITS.authorSuggestions.default });
    expect(accepts(authorListQuerySchema, { limit: '50', q: 'a'.repeat(120) })).toBe(true);
    expect(rejectedPaths(authorListQuerySchema, { limit: '51' })).toEqual(['limit']);
    expect(rejectedPaths(authorListQuerySchema, { q: 'a'.repeat(121) })).toEqual(['q']);
  });
});

describe('utf8ByteLength', () => {
  it('agrees with the platform encoder for every width of character', () => {
    const samples = [
      '',
      'plain ascii',
      'Kakuzō',
      '€uro',
      '日本語',
      '🔒🔑',
      'e\u0301',
      '\u0000',
      '\u07ff\u0800\uffff',
    ];

    for (const sample of samples) {
      expect(utf8ByteLength(sample), JSON.stringify(sample)).toBe(
        Buffer.byteLength(sample, 'utf8'),
      );
    }
  });
});
