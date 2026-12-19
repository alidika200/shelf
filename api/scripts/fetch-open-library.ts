/**
 * One-off script that builds the seed snapshot (`prisma/data/books.json`) from
 * Open Library. The snapshot is committed, so seeding never needs the network
 * and always produces the same library.
 *
 *   npm run seed:fetch -w api
 *
 * For each curated genre it asks Open Library for the most widely published
 * English-language works on that subject, keeps those with a cover and an
 * author, then fetches each work's description.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUTPUT = resolve(dirname(fileURLToPath(import.meta.url)), '../prisma/data/books.json');
const BASE_URL = 'https://openlibrary.org';
const USER_AGENT = 'book-library-seed-script/0.1 (coding exercise)';

const BOOKS_PER_GENRE = 18;
/** Fetch more than we keep: some results lack a cover or repeat another genre's. */
const CANDIDATES_PER_GENRE = 90;
const MAX_AUTHORS = 3;
const MAX_GENRES_PER_BOOK = 3;
const MAX_TITLE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 2000;
const DESCRIPTION_CONCURRENCY = 5;

/**
 * Open Library subjects are free-form and number in the hundreds of thousands,
 * so the library uses this fixed list and maps each entry to one subject.
 */
const GENRES = [
  { name: 'Adventure', slug: 'adventure', subject: 'adventure' },
  { name: 'Biography', slug: 'biography', subject: 'biography' },
  { name: "Children's", slug: 'childrens', subject: 'juvenile fiction' },
  { name: 'Classics', slug: 'classics', subject: 'classic literature' },
  { name: 'Fantasy', slug: 'fantasy', subject: 'fantasy' },
  { name: 'Historical Fiction', slug: 'historical-fiction', subject: 'historical fiction' },
  { name: 'History', slug: 'history', subject: 'history' },
  { name: 'Horror', slug: 'horror', subject: 'horror' },
  { name: 'Humor', slug: 'humor', subject: 'humor' },
  { name: 'Mystery', slug: 'mystery', subject: 'mystery' },
  { name: 'Philosophy', slug: 'philosophy', subject: 'philosophy' },
  { name: 'Poetry', slug: 'poetry', subject: 'poetry' },
  { name: 'Psychology', slug: 'psychology', subject: 'psychology' },
  { name: 'Romance', slug: 'romance', subject: 'romance' },
  { name: 'Science', slug: 'science', subject: 'science' },
  { name: 'Science Fiction', slug: 'science-fiction', subject: 'science fiction' },
  { name: 'Thriller', slug: 'thriller', subject: 'thriller' },
  { name: 'Young Adult', slug: 'young-adult', subject: 'young adult fiction' },
] as const;

interface SearchDoc {
  key: string; // "/works/OL45804W"
  title?: string;
  author_name?: string[];
  first_publish_year?: number;
  cover_i?: number;
}

export interface SnapshotBook {
  openLibraryKey: string;
  title: string;
  authors: string[];
  publishedYear: number | null;
  coverId: number;
  description: string | null;
  genres: string[];
}

export interface Snapshot {
  source: string;
  genres: { name: string; slug: string }[];
  books: SnapshotBook[];
}

async function getJson<T>(url: string, attempt = 1): Promise<T> {
  const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (response.ok) return (await response.json()) as T;

  const retryable = response.status === 429 || response.status >= 500;
  if (retryable && attempt < 4) {
    await new Promise((done) => setTimeout(done, 1000 * 2 ** attempt));
    return getJson<T>(url, attempt + 1);
  }
  throw new Error(`Open Library returned ${response.status} for ${url}`);
}

async function searchSubject(subject: string): Promise<SearchDoc[]> {
  const params = new URLSearchParams({
    q: `subject:"${subject}" language:eng`,
    fields: 'key,title,author_name,first_publish_year,cover_i',
    sort: 'editions',
    limit: String(CANDIDATES_PER_GENRE),
  });
  const result = await getJson<{ docs: SearchDoc[] }>(`${BASE_URL}/search.json?${params}`);
  return result.docs;
}

/** Descriptions are either a plain string or `{ type, value }`. */
function cleanDescription(raw: unknown): string | null {
  const text =
    typeof raw === 'string'
      ? raw
      : typeof raw === 'object' && raw !== null && 'value' in raw && typeof raw.value === 'string'
        ? raw.value
        : null;
  if (!text) return null;

  const cleaned = text
    // Editors often append source notes, link lists and "contains" tables.
    .split(
      /\r?\n\s*-{4,}|\(\[source\]|\[source\]|\r?\n\s*\[1\]:|\r?\n\s*(?:Contains|Also contained in):/i,
    )[0]!
    .replace(/\[([^\]]+)\]\[\d+\]/g, '$1') // [text][1] -> text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [text](url) -> text
    .replace(/[*_]{1,2}([^*_]+)[*_]{1,2}/g, '$1') // *emphasis* -> emphasis
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (cleaned.length < 40) return null; // too short to be a real blurb
  if (cleaned.length <= MAX_DESCRIPTION_LENGTH) return cleaned;

  // Cut at the last sentence end that fits, so text never stops mid-word.
  const clipped = cleaned.slice(0, MAX_DESCRIPTION_LENGTH);
  const lastStop = clipped.lastIndexOf('. ');
  return lastStop > 200 ? clipped.slice(0, lastStop + 1) : clipped;
}

async function fetchDescription(workKey: string): Promise<string | null> {
  try {
    const work = await getJson<{ description?: unknown }>(`${BASE_URL}${workKey}.json`);
    return cleanDescription(work.description);
  } catch (error) {
    console.warn(`  no description for ${workKey}: ${(error as Error).message}`);
    return null;
  }
}

function normalise(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/g, ' ');
}

function validYear(year: number | undefined): number | null {
  return year !== undefined && Number.isInteger(year) && year >= 1 && year <= 2100 ? year : null;
}

async function main(): Promise<void> {
  const byKey = new Map<string, SnapshotBook>();
  /** Same book catalogued twice under different work keys. */
  const seenTitles = new Map<string, string>();

  for (const genre of GENRES) {
    const docs = await searchSubject(genre.subject);
    let kept = 0;

    for (const doc of docs) {
      if (kept >= BOOKS_PER_GENRE) break;

      const existing = byKey.get(doc.key);
      if (existing) {
        // Already picked for another genre: tag it, but keep looking so this
        // genre still gets its full share of books.
        if (existing.genres.length < MAX_GENRES_PER_BOOK) existing.genres.push(genre.slug);
        continue;
      }

      const title = doc.title ? normalise(doc.title) : '';
      const authors = [...new Set((doc.author_name ?? []).map(normalise).filter(Boolean))].slice(
        0,
        MAX_AUTHORS,
      );
      if (!title || title.length > MAX_TITLE_LENGTH || authors.length === 0 || !doc.cover_i) {
        continue;
      }

      const titleKey = `${title.toLowerCase()}|${authors[0]!.toLowerCase()}`;
      if (seenTitles.has(titleKey)) continue;
      seenTitles.set(titleKey, doc.key);

      byKey.set(doc.key, {
        openLibraryKey: doc.key,
        title,
        authors,
        publishedYear: validYear(doc.first_publish_year),
        coverId: doc.cover_i,
        description: null,
        genres: [genre.slug],
      });
      kept += 1;
    }

    console.log(`${genre.name}: kept ${kept} of ${docs.length} candidates`);
  }

  const books = [...byKey.values()];
  console.log(`Fetching descriptions for ${books.length} books...`);
  for (let index = 0; index < books.length; index += DESCRIPTION_CONCURRENCY) {
    const batch = books.slice(index, index + DESCRIPTION_CONCURRENCY);
    const descriptions = await Promise.all(
      batch.map((book) => fetchDescription(book.openLibraryKey)),
    );
    batch.forEach((book, offset) => {
      book.description = descriptions[offset] ?? null;
    });
  }

  // Stable order, so re-running the script produces a reviewable diff.
  books.sort((a, b) => a.openLibraryKey.localeCompare(b.openLibraryKey));
  for (const book of books) book.genres.sort();

  const snapshot: Snapshot = {
    source: 'Open Library (https://openlibrary.org), search and works APIs',
    genres: GENRES.map(({ name, slug }) => ({ name, slug })),
    books,
  };

  await mkdir(dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');

  const withDescription = books.filter((book) => book.description).length;
  console.log(`Wrote ${books.length} books (${withDescription} with a description) to ${OUTPUT}`);
}

await main();
