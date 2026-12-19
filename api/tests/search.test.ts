import {
  BOOK_SORTS,
  type Book,
  type BookInput,
  type Page,
  type Review,
} from '@book-library/shared';
import request, { type Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { encodeCursor } from '../src/lib/cursor.js';
import {
  approveAllBooks,
  app,
  bookInput,
  createGenres,
  resetDatabase,
  signedInAgent,
} from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

type Agent = Awaited<ReturnType<typeof signedInAgent>>['agent'];
type Getter = { get(url: string): request.Test };

const titles = (page: Page<Book>) => page.items.map((book) => book.title);
const cursorOf = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Adds a book and approves it: these tests are about the public catalogue. */
const add = async (agent: Agent, input: BookInput) => {
  const book = (await agent.post('/api/books').send(input).expect(201)).body as Book;
  await approveAllBooks();
  return book;
};

const search = async (q: string, extra: Record<string, string | number> = {}) =>
  (
    await request(app)
      .get('/api/books')
      .query({ q, ...extra })
      .expect(200)
  ).body as Page<Book>;

/** Follows `nextCursor` to the end and returns every item id in the order served. */
async function everyPage(
  client: Getter,
  url: string,
  query: Record<string, string | number>,
): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const response: Response = await client
      .get(url)
      .query({ ...query, ...(cursor ? { cursor } : {}) })
      .expect(200);
    const page = response.body as Page<{ id: string }>;
    ids.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor;
  } while (cursor);
  return ids;
}

describe('search', () => {
  async function shelf() {
    const [fantasy] = await createGenres('Fantasy');
    const { agent } = await signedInAgent('owner@example.com');
    const book = (overrides: Partial<BookInput>) =>
      add(agent, bookInput({ description: null, genreIds: [fantasy!.id], ...overrides }));

    await book({ title: 'The Book of Tea', authors: ['Okakura Kakuzō'], publishedYear: 1906 });
    await book({ title: 'Of Mice and Men', authors: ['John Steinbeck'], publishedYear: 1937 });
    await book({ title: '1984', authors: ['George Orwell'], publishedYear: 1949 });
    await book({ title: 'Catch-22', authors: ['Joseph Heller'], publishedYear: 1961 });
    await book({ title: 'Fahrenheit 451', authors: ['Ray Bradbury'], publishedYear: 1953 });
    await book({ title: 'Les Misérables', authors: ['Victor Hugo'], publishedYear: 1862 });
    await book({ title: "The Handmaid's Tale", authors: ['Margaret Atwood'], publishedYear: 1985 });
    await book({ title: 'Война и мир', authors: ['Лев Толстой'], publishedYear: 1869 });
    return { agent, fantasy: fantasy! };
  }

  it('finds books by words a stemmer would throw away', async () => {
    await shelf();

    // "the", "of" and "and" are English stop words; the exact-word index still has them.
    expect(titles(await search('the', { sort: 'title' }))).toEqual([
      'The Book of Tea',
      "The Handmaid's Tale",
    ]);
    expect(titles(await search('of the'))).toEqual(['The Book of Tea']);
    expect(titles(await search('of and'))).toEqual(['Of Mice and Men']);
  });

  it('finds titles that are numbers, by the whole number or its first digits', async () => {
    await shelf();

    expect(titles(await search('1984'))).toEqual(['1984']);
    expect(titles(await search('19'))).toEqual(['1984']);
    expect(titles(await search('fahrenheit 45'))).toEqual(['Fahrenheit 451']);
  });

  it('searches titles, authors and descriptions, not the year of publication', async () => {
    await shelf();

    expect((await search('1949')).total).toBe(0);
    expect((await search('1906')).total).toBe(0);
  });

  it('finds a hyphenated title typed with its hyphen, or by its first word', async () => {
    await shelf();

    expect(titles(await search('catch-22'))).toEqual(['Catch-22']);
    expect(titles(await search('Catch'))).toEqual(['Catch-22']);
  });

  // DEFECT (low): PostgreSQL indexes the "-22" of "Catch-22" as the signed
  // number -22, so neither the stemmed query nor the prefix query for "22"
  // matches it. A title made of a word, a hyphen and a number cannot be found
  // by typing a space instead of the hyphen, or by the number alone.
  it.fails(
    'finds a word-hyphen-number title typed with a space instead of the hyphen',
    async () => {
      await shelf();

      expect(titles(await search('catch 22'))).toEqual(['Catch-22']);
    },
  );

  it('finds a title with an apostrophe, typed straight, curly or not at all', async () => {
    await shelf();

    expect(titles(await search("handmaid's tale"))).toEqual(["The Handmaid's Tale"]);
    expect(titles(await search('handmaid’s tale'))).toEqual(["The Handmaid's Tale"]);
    expect(titles(await search('handmaid tale'))).toEqual(["The Handmaid's Tale"]);
  });

  it('finds accented and non-Latin names as typed, in any case, complete or partial', async () => {
    await shelf();

    for (const q of ['Kakuzō', 'KAKUZŌ', 'kakuz', 'okakura kak']) {
      expect(titles(await search(q)), q).toEqual(['The Book of Tea']);
    }
    for (const q of ['Misérables', 'misér', 'LES MISÉRABLES']) {
      expect(titles(await search(q)), q).toEqual(['Les Misérables']);
    }
    for (const q of ['Толстой', 'толст', 'война и мир', 'ВОЙНА']) {
      expect(titles(await search(q)), q).toEqual(['Война и мир']);
    }
  });

  it('finds an accented name typed with a separate combining accent', async () => {
    await shelf();
    const decomposed = 'Kakuzō'.normalize('NFD');
    expect(decomposed).not.toBe('Kakuzō');

    expect(titles(await search(decomposed))).toEqual(['The Book of Tea']);
  });

  it('lets only the last word be incomplete', async () => {
    await shelf();

    expect(titles(await search('mice me'))).toEqual(['Of Mice and Men']);
    expect((await search('mic men')).total).toBe(0);
    expect((await search('oka kakuzō')).total).toBe(0);
  });

  it('requires every word, wherever in the book each one is found', async () => {
    const { agent, fantasy } = await shelf();
    await add(
      agent,
      bookInput({
        title: 'Brave New World',
        description: 'A sterile future of engineered happiness.',
        authors: ['Aldous Huxley'],
        genreIds: [fantasy.id],
      }),
    );

    // Title word + author word + description word.
    expect(titles(await search('brave huxley happiness'))).toEqual(['Brave New World']);
    expect((await search('brave orwell')).total).toBe(0);
  });

  it('treats a search with nothing searchable in it as no search at all', async () => {
    await shelf();
    const everything = titles((await request(app).get('/api/books').expect(200)).body);

    for (const q of ['   ', '-', '?!', '"', '&|!():*<>', '’']) {
      expect(titles(await search(q)), q).toEqual(everything);
    }
  });

  it('accepts a search of exactly 100 characters and rejects 101', async () => {
    await shelf();

    expect((await search('z'.repeat(100))).total).toBe(0);
    expect((await search(`${'mice '.repeat(19)}mic`)).total).toBe(1); // 98 characters, 20 words
    await request(app)
      .get('/api/books')
      .query({ q: 'z'.repeat(101) })
      .expect(400);
  });

  it('ranks by relevance by default while searching, and honours an explicit sort instead', async () => {
    const { agent, fantasy } = await shelf();
    await add(
      agent,
      bookInput({
        title: 'Zen Gardens',
        description: 'Includes a chapter on the tea ceremony.',
        authors: ['A. Gardener'],
        publishedYear: 2001,
        genreIds: [fantasy.id],
      }),
    );
    await add(
      agent,
      bookInput({
        title: 'An Almanac',
        description: null,
        authors: ['Tea Leoni'],
        publishedYear: null,
        genreIds: [fantasy.id],
      }),
    );

    // Title hit, then author hit, then description hit.
    expect(titles(await search('tea'))).toEqual(['The Book of Tea', 'An Almanac', 'Zen Gardens']);
    expect(titles(await search('tea', { sort: 'title' }))).toEqual([
      'An Almanac',
      'The Book of Tea',
      'Zen Gardens',
    ]);
    expect(titles(await search('tea', { sort: 'year' }))).toEqual([
      'Zen Gardens',
      'The Book of Tea',
      'An Almanac',
    ]);
  });

  it('falls back to newest first when relevance is asked for without a search', async () => {
    await shelf();

    const byRelevance = await request(app).get('/api/books').query({ sort: 'relevance' });
    const byNewest = await request(app).get('/api/books').query({ sort: 'newest' });

    expect(titles(byRelevance.body)).toEqual(titles(byNewest.body));
    expect(titles(byNewest.body)[0]).toBe('Война и мир');
  });
});

describe('author suggestions', () => {
  async function authors(...names: string[]) {
    const [fantasy] = await createGenres('Fantasy');
    const { agent } = await signedInAgent('owner@example.com');
    for (const [index, name] of names.entries()) {
      await add(
        agent,
        bookInput({ title: `Book ${index}`, authors: [name], genreIds: [fantasy!.id] }),
      );
    }
  }
  const suggest = async (query: Record<string, string | number>) =>
    (
      (await request(app).get('/api/authors').query(query).expect(200)).body.items as {
        name: string;
      }[]
    ).map((author) => author.name);

  it('lists authors alphabetically, 10 by default and at most 50', async () => {
    await authors(
      ...Array.from({ length: 12 }, (_, i) => `Author ${String(12 - i).padStart(2, '0')}`),
    );

    const byDefault = await suggest({});
    expect(byDefault).toHaveLength(10);
    expect(byDefault).toEqual([...byDefault].sort());
    expect(byDefault[0]).toBe('Author 01');
    expect(await suggest({ limit: 1 })).toEqual(['Author 01']);
    expect(await suggest({ limit: 50 })).toHaveLength(12);
    await request(app).get('/api/authors').query({ limit: 51 }).expect(400);
    await request(app).get('/api/authors').query({ limit: 0 }).expect(400);
    await request(app).get('/api/authors').query({ page: 2 }).expect(400);
  });

  it('matches accented names in either Unicode form and ignores extra spaces', async () => {
    await authors('Okakura Kakuzō', 'Ursula K. Le Guin');

    expect(await suggest({ q: 'kakuzō' })).toEqual(['Okakura Kakuzō']);
    expect(await suggest({ q: 'kakuzō'.normalize('NFD') })).toEqual(['Okakura Kakuzō']);
    expect(await suggest({ q: '  le   guin ' })).toEqual(['Ursula K. Le Guin']);
    expect(await suggest({ q: 'nobody' })).toEqual([]);
  });

  it('treats % and _ as ordinary characters', async () => {
    await authors('Okakura Kakuzō', 'Ursula K. Le Guin');

    expect(await suggest({ q: '%' })).toEqual([]);
    expect(await suggest({ q: '_' })).toEqual([]);
    expect(await suggest({ q: 'u_s%a' })).toEqual([]);
  });
});

describe('filters', () => {
  /**
   * One book that passes every filter at once, and one decoy for each filter
   * that differs from it in exactly that respect.
   */
  async function decoys() {
    const [fantasy, horror, science] = await createGenres('Fantasy', 'Horror', 'Science');
    const me = await signedInAgent('me@example.com');
    const other = await signedInAgent('other@example.com');
    const base = {
      title: 'Dragon Lore',
      description: null,
      authors: ['Ann Author'],
      publishedYear: 1990,
      genreIds: [fantasy!.id],
    };

    const target = await add(me.agent, bookInput(base));
    const wrongOwner = await add(other.agent, bookInput(base));
    const notFavourite = await add(me.agent, bookInput(base));
    const wrongGenre = await add(me.agent, bookInput({ ...base, genreIds: [horror!.id] }));
    const wrongAuthor = await add(me.agent, bookInput({ ...base, authors: ['Bob Writer'] }));
    const tooOld = await add(me.agent, bookInput({ ...base, publishedYear: 1979 }));
    const tooNew = await add(me.agent, bookInput({ ...base, publishedYear: 2001 }));
    const undated = await add(me.agent, bookInput({ ...base, publishedYear: null }));
    const wrongWords = await add(me.agent, bookInput({ ...base, title: 'Wyvern Lore' }));
    for (const book of [
      target,
      wrongOwner,
      wrongGenre,
      wrongAuthor,
      tooOld,
      tooNew,
      undated,
      wrongWords,
    ]) {
      await me.agent.put(`/api/books/${book.id}/favourite`).expect(200);
    }

    const author = await prisma.author.findFirstOrThrow({ where: { name: 'Ann Author' } });
    const all = {
      mine: 'true',
      favourites: 'true',
      genres: 'fantasy,science',
      authorId: author.id,
      yearFrom: 1980,
      yearTo: 2000,
      q: 'dragon',
    };
    return {
      me,
      other,
      all,
      target,
      decoy: {
        wrongOwner,
        notFavourite,
        wrongGenre,
        wrongAuthor,
        tooOld,
        tooNew,
        undated,
        wrongWords,
      },
      genres: { fantasy: fantasy!, horror: horror!, science: science! },
    };
  }

  const ids = (response: Response) => (response.body as Page<Book>).items.map((book) => book.id);

  it('applies mine, favourites, genres, author, year range and search together', async () => {
    const { me, all, target } = await decoys();

    const response = await me.agent.get('/api/books').query(all).expect(200);

    expect(ids(response)).toEqual([target.id]);
    expect(response.body.total).toBe(1);
    expect(response.body.nextCursor).toBeNull();
  });

  it.each([
    ['mine', 'wrongOwner'],
    ['favourites', 'notFavourite'],
    ['genres', 'wrongGenre'],
    ['authorId', 'wrongAuthor'],
    ['yearFrom', 'tooOld'],
    ['yearTo', 'tooNew'],
    ['q', 'wrongWords'],
  ] as const)(
    'lets exactly one more book through when %s is dropped',
    async (filter, decoyName) => {
      const { me, all, target, decoy } = await decoys();
      const rest: Record<string, string | number> = { ...all };
      delete rest[filter];

      const response = await me.agent.get('/api/books').query(rest).expect(200);

      expect(ids(response).sort()).toEqual([target.id, decoy[decoyName].id].sort());
      expect(response.body.total).toBe(2);
    },
  );

  it('leaves undated books out as soon as either end of a year range is given', async () => {
    const { me, decoy } = await decoys();

    const from = await me.agent.get('/api/books').query({ yearFrom: 1 });
    const to = await me.agent.get('/api/books').query({ yearTo: 2100 });
    const neither = await me.agent.get('/api/books');

    expect(ids(from)).not.toContain(decoy.undated.id);
    expect(ids(to)).not.toContain(decoy.undated.id);
    expect(ids(neither)).toContain(decoy.undated.id);
    expect(from.body.total).toBe(neither.body.total - 1);
  });

  it('includes both ends of the year range, and matches nothing when the range is backwards', async () => {
    const { decoy } = await decoys();
    const list = (query: Record<string, number>) =>
      request(app).get('/api/books').query(query).expect(200);

    expect(ids(await list({ yearFrom: 1979, yearTo: 1979 }))).toEqual([decoy.tooOld.id]);
    expect(ids(await list({ yearFrom: 2001, yearTo: 2001 }))).toEqual([decoy.tooNew.id]);
    const backwards = await list({ yearFrom: 2000, yearTo: 1980 });
    expect(backwards.body).toEqual({ items: [], nextCursor: null, total: 0 });
  });

  it('matches genre slugs in any case, ignores unknown and repeated ones, and lists each book once', async () => {
    const { me, decoy, genres } = await decoys();
    const both = await add(
      me.agent,
      bookInput({ title: 'Two Genres', genreIds: [genres.horror.id, genres.science.id] }),
    );
    const list = (value: string) =>
      request(app).get('/api/books').query({ genres: value }).expect(200);

    const horror = [decoy.wrongGenre.id, both.id].sort();
    expect(ids(await list('horror')).sort()).toEqual(horror);
    expect(ids(await list('HORROR')).sort()).toEqual(horror);
    expect(ids(await list('horror,horror, horror ,')).sort()).toEqual(horror);
    expect(ids(await list('horror,no-such-genre')).sort()).toEqual(horror);
    // A book in two of the requested genres is one result, and counted once.
    const twoGenres = await list('horror,science');
    expect(ids(twoGenres).sort()).toEqual(horror);
    expect(twoGenres.body.total).toBe(2);
    expect((await list('no-such-genre')).body).toEqual({ items: [], nextCursor: null, total: 0 });
    // The name is not the slug.
    expect((await list('Science Fiction')).body.total).toBe(0);
  });

  it('treats an empty genres value as no genre filter', async () => {
    await decoys();
    const unfiltered = await request(app).get('/api/books').expect(200);

    for (const value of ['', ',', ' , ,']) {
      const response = await request(app).get('/api/books').query({ genres: value }).expect(200);

      expect(response.body.total, JSON.stringify(value)).toBe(unfiltered.body.total);
    }
  });

  it('matches nothing for an author id that does not exist', async () => {
    await decoys();

    const response = await request(app)
      .get('/api/books')
      .query({ authorId: '3f2c1a9e-8b7d-4c6a-9e5f-1a2b3c4d5e6f' })
      .expect(200);

    expect(response.body).toEqual({ items: [], nextCursor: null, total: 0 });
  });

  it('asks guests to sign in only when a personal filter is switched on', async () => {
    await decoys();
    const guest = (query: Record<string, string>) => request(app).get('/api/books').query(query);

    await guest({ mine: 'false', favourites: 'false' }).expect(200);
    const personal: Record<string, string>[] = [
      { mine: 'true' },
      { favourites: 'true' },
      { mine: 'true', favourites: 'false' },
    ];
    for (const query of personal) {
      const response = await guest(query);

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
    }
  });

  it('reports the number of matches, not the size of the page', async () => {
    const { me } = await decoys();

    const response = await me.agent.get('/api/books').query({ mine: 'true', limit: 3 }).expect(200);

    expect(response.body.items).toHaveLength(3);
    expect(response.body.total).toBe(8);
    expect(response.body.nextCursor).toEqual(expect.any(String));
  });
});

describe('paging', () => {
  /**
   * Nine books built to tie on every sort key: one title, one creation time,
   * repeated and missing years, repeated and missing ratings. Only the id can
   * order them, which is what makes paging stable.
   */
  async function ties() {
    const [fantasy] = await createGenres('Fantasy');
    const owner = await signedInAgent('owner@example.com');
    const ann = await signedInAgent('ann@example.com');
    const ben = await signedInAgent('ben@example.com');
    const years = [2000, 2000, 2000, null, null, null, 1990, 1990, null];
    const books: Book[] = [];
    for (const publishedYear of years) {
      books.push(
        await add(
          owner.agent,
          bookInput({
            title: 'Same Title',
            description: 'Same text.',
            publishedYear,
            genreIds: [fantasy!.id],
          }),
        ),
      );
    }
    await prisma.book.updateMany({ data: { createdAt: new Date('2024-01-01T00:00:00.000Z') } });

    const rate = (agent: Agent, book: Book, rating: number) =>
      agent.put(`/api/books/${book.id}/reviews/mine`).send({ rating }).expect(200);
    // Averages: 5, 5, 4 (two reviews), 4 (two reviews), 4 (one review), 3, then three unrated.
    await rate(ann.agent, books[0]!, 5);
    await rate(ann.agent, books[1]!, 5);
    await rate(ann.agent, books[2]!, 5);
    await rate(ben.agent, books[2]!, 3);
    await rate(ann.agent, books[3]!, 4);
    await rate(ben.agent, books[3]!, 4);
    await rate(ann.agent, books[4]!, 4);
    await rate(ann.agent, books[5]!, 3);
    return { books, owner };
  }

  const querySort = (sort: string): Record<string, string> =>
    sort === 'relevance' ? { sort, q: 'same' } : { sort };

  it.each(BOOK_SORTS)(
    'serves every book exactly once, in one fixed order, when sorted by %s',
    async (sort) => {
      const { books } = await ties();

      const inOnePage = await everyPage(request(app), '/api/books', {
        ...querySort(sort),
        limit: 60,
      });
      const twoAtATime = await everyPage(request(app), '/api/books', {
        ...querySort(sort),
        limit: 2,
      });
      const fourAtATime = await everyPage(request(app), '/api/books', {
        ...querySort(sort),
        limit: 4,
      });

      expect(inOnePage).toHaveLength(books.length);
      expect(new Set(inOnePage).size).toBe(books.length);
      expect(twoAtATime).toEqual(inOnePage);
      expect(fourAtATime).toEqual(inOnePage);
    },
  );

  it('orders by year with undated books last, and by rating with more reviews first and unrated books last', async () => {
    await ties();
    const list = async (sort: string) =>
      ((await request(app).get('/api/books').query({ sort }).expect(200)).body as Page<Book>).items;

    expect((await list('year')).map((book) => book.publishedYear)).toEqual([
      2000,
      2000,
      2000,
      1990,
      1990,
      null,
      null,
      null,
      null,
    ]);
    expect((await list('rating')).map((book) => [book.averageRating, book.reviewCount])).toEqual([
      [5, 1],
      [5, 1],
      [4, 2],
      [4, 2],
      [4, 1],
      [3, 1],
      [null, 0],
      [null, 0],
      [null, 0],
    ]);
  });

  it('breaks every tie by id, so the order is the same on every request', async () => {
    const { books } = await ties();
    const byId = books.map((book) => book.id).sort();

    for (const sort of ['newest', 'title', 'relevance']) {
      const served = await everyPage(request(app), '/api/books', { ...querySort(sort), limit: 4 });

      expect(served, sort).toEqual(byId);
    }
  });

  it('ends exactly at the last book: no cursor when the page is the last, even if it is full', async () => {
    await ties();
    const page = async (query: Record<string, string | number>) =>
      (await request(app).get('/api/books').query(query).expect(200)).body as Page<Book>;

    const firstThree = await page({ limit: 3 });
    const nextThree = await page({ limit: 3, cursor: firstThree.nextCursor! });
    const lastThree = await page({ limit: 3, cursor: nextThree.nextCursor! });

    expect(lastThree.items).toHaveLength(3);
    expect(lastThree.nextCursor).toBeNull();
    expect((await page({ limit: 9 })).nextCursor).toBeNull();
    expect((await page({ limit: 8 })).nextCursor).not.toBeNull();
  });

  it('pages through a book’s reviews exactly once, in one fixed order', async () => {
    const [fantasy] = await createGenres('Fantasy');
    const owner = await signedInAgent('owner@example.com');
    const book = await add(owner.agent, bookInput({ genreIds: [fantasy!.id] }));
    const url = `/api/books/${book.id}/reviews`;
    for (let n = 0; n < 7; n += 1) {
      const { agent } = await signedInAgent(`reader${n}@example.com`);
      await agent
        .put(`${url}/mine`)
        .send({ rating: (n % 5) + 1 })
        .expect(200);
    }
    // The same moment for all of them, so only the id tie-break orders the list.
    await prisma.$executeRaw`UPDATE reviews SET updated_at = '2024-01-01T00:00:00Z'`;

    const inOnePage = await everyPage(request(app), url, { limit: 50 });
    const threeAtATime = await everyPage(request(app), url, { limit: 3 });

    expect(inOnePage).toHaveLength(7);
    expect(inOnePage).toEqual([...inOnePage].sort());
    expect(threeAtATime).toEqual(inOnePage);
  });
});

describe('cursor tampering', () => {
  const TAMPERED: [string, string][] = [
    ['plain text', 'next-page'],
    ['a bare number', '24'],
    ['a negative offset', cursorOf({ o: -1 })],
    ['a fractional offset', cursorOf({ o: 1.5 })],
    ['an offset beyond the maximum', cursorOf({ o: 100_001 })],
    ['an offset given as text', cursorOf({ o: '24' })],
    ['SQL where the offset should be', cursorOf({ o: '0; DROP TABLE books' })],
    ['an offset too large to be a number', Buffer.from('{"o":1e999}').toString('base64url')],
    ['another JSON shape', cursorOf([24])],
    ['JSON null', cursorOf(null)],
    ['a differently named field', cursorOf({ offset: 24 })],
    ['a truncated cursor', encodeCursor(24).slice(0, -3)],
    ['more than 200 characters', cursorOf({ o: 1, pad: 'x'.repeat(200) })],
  ];

  async function bookWithReviews() {
    const [fantasy] = await createGenres('Fantasy');
    const owner = await signedInAgent('owner@example.com');
    const reader = await signedInAgent('reader@example.com');
    const book = await add(owner.agent, bookInput({ genreIds: [fantasy!.id] }));
    await add(owner.agent, bookInput({ title: 'Second', genreIds: [fantasy!.id] }));
    await owner.agent.put(`/api/books/${book.id}/reviews/mine`).send({ rating: 5 }).expect(200);
    await reader.agent.put(`/api/books/${book.id}/reviews/mine`).send({ rating: 4 }).expect(200);
    return { book, reviewsUrl: `/api/books/${book.id}/reviews` };
  }

  it.each(TAMPERED)('rejects %s as a cursor on both lists', async (_name, cursor) => {
    const { reviewsUrl } = await bookWithReviews();

    for (const url of ['/api/books', reviewsUrl]) {
      const response = await request(app).get(url).query({ cursor });

      expect(response.status, url).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.details).toEqual([
        { path: 'cursor', message: expect.any(String) },
      ]);
    }
  });

  it('answers with an empty last page for a well-formed cursor that points past the end', async () => {
    const { reviewsUrl } = await bookWithReviews();

    for (const url of ['/api/books', reviewsUrl]) {
      for (const offset of [2, 3, 100_000]) {
        const response = await request(app)
          .get(url)
          .query({ cursor: encodeCursor(offset) });

        expect(response.status, `${url} ${offset}`).toBe(200);
        expect(response.body).toEqual({ items: [], nextCursor: null, total: 2 });
      }
    }
  });

  it('gives away nothing when a cursor is used with other filters than it came from', async () => {
    const { book, reviewsUrl } = await bookWithReviews();
    const first = (await request(app).get('/api/books').query({ limit: 1 }).expect(200))
      .body as Page<Book>;

    // Offset 1 of a search with one match: an empty page, not an error.
    const narrowed = await request(app)
      .get('/api/books')
      .query({ q: 'second', cursor: first.nextCursor! })
      .expect(200);
    expect(narrowed.body).toEqual({ items: [], nextCursor: null, total: 1 });

    // The cursor is only a position; on another list it selects by that list's own rules.
    const onReviews = await request(app)
      .get(reviewsUrl)
      .query({ cursor: first.nextCursor! })
      .expect(200);
    const reviews = (onReviews.body as Page<Review>).items;
    expect(reviews).toHaveLength(1);
    expect(await prisma.review.count({ where: { id: reviews[0]!.id, bookId: book.id } })).toBe(1);
  });
});
