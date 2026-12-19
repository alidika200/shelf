# Shelf — a book library

A web application for browsing, searching and managing a shared library of books. It has a React front end and a Node API backed by PostgreSQL, and ships with 324 real books from [Open Library](https://openlibrary.org).

- **Live app:** _added after deployment_
- **Design decisions and AI usage:** [DECISIONS.md](DECISIONS.md)

## What it does

- Browse a library of books with covers, authors, genres, publication year and description.
- Search by title, author or description. Results are ranked, and the last word you type matches as a prefix, so `harr` finds "Harry Potter".
- Filter by genre, author and year range, show only the books you added, and sort by relevance, newest, title or year.
- Create an account and sign in.
- Suggest a book that is missing from the library. Volunteers and administrators approve or reject suggestions, and only approved books appear in the public catalogue.
- Mark books as favourites and list just those.
- Rate a book from one to five stars with an optional written review, and reply to other people's reviews. Books show their average rating and can be sorted by it.
- Works on phone, tablet and desktop.

### Roles

| Who       | Can do                                                                                         |
| --------- | ---------------------------------------------------------------------------------------------- |
| Guest     | Browse, search and filter                                                                      |
| User      | Also suggest books, and edit or delete their own until approved; favourite, review and reply   |
| Volunteer | Also approve or reject suggestions, and edit any book; books they add are approved immediately |
| Admin     | Also delete any book, review or reply                                                          |

The rules are enforced by the API. Each book in a response carries `permissions.canEdit` and `permissions.canDelete` for the current viewer, and the UI shows controls from those flags.

## Tech stack

| Part                        | Tools                                                                                                          |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Front end (`web/`)          | React 19, TypeScript, Vite, React Router, TanStack Query, React Hook Form                                      |
| API (`api/`)                | Node 26, Express 5, TypeScript, Prisma 7, PostgreSQL 17                                                        |
| Shared contract (`shared/`) | Zod schemas and TypeScript types used by both sides                                                            |
| Tests                       | Vitest and Supertest (API, against a real database), Vitest and Testing Library (web), Playwright (end to end) |
| Tooling                     | npm workspaces, ESLint, Prettier, Docker Compose                                                               |
| Hosting                     | Vercel (web), Render (API and database)                                                                        |

## Run it with Docker

The only requirement is Docker.

```bash
docker compose up --build
```

Then open <http://localhost:8080>. The first start builds the images, applies the database migrations and loads the starter library, which takes a minute or two.

| Service    | Address                            |
| ---------- | ---------------------------------- |
| Web app    | <http://localhost:8080>            |
| API        | <http://localhost:3000/api/health> |
| PostgreSQL | `localhost:5432`                   |

If a port is already in use, set `WEB_PORT`, `API_PORT` or `POSTGRES_PORT`, for example `WEB_PORT=9090 docker compose up --build`.

### Starter accounts (local only)

| Role      | Email                   | Password                 |
| --------- | ----------------------- | ------------------------ |
| Admin     | `admin@example.com`     | `admin-password-123`     |
| Volunteer | `volunteer@example.com` | `volunteer-password-123` |
| User      | `demo@example.com`      | `demo-password-123`      |

The demo user owns 14 of the seeded books, so you can see the difference between your own books and other people's straight away. These passwords are defaults for local use; the hosted app uses different ones set in its environment.

To start again from an empty database: `docker compose down --volumes`.

## Run it for development

Requires Node 26 (see `.nvmrc`) and Docker for the database.

```bash
npm install
cp .env.example .env          # local settings; never committed
npm run db:up                 # PostgreSQL in Docker
npm run build -w shared       # compile the shared contract
npm run db:deploy -w api      # apply migrations
npm run db:seed -w api        # load the starter library (skips if books exist)
npm run dev -w api            # API on http://localhost:3000
npm run dev -w web            # web app on http://localhost:5173
```

The Vite dev server forwards `/api` to the API, so the browser talks to one origin exactly as it does in production.

### Useful commands

| Command                     | What it does                                                |
| --------------------------- | ----------------------------------------------------------- |
| `npm run lint`              | ESLint across the repository                                |
| `npm run format:check`      | Prettier check                                              |
| `npm run typecheck`         | Type-check all three packages                               |
| `npm test`                  | API and web tests                                           |
| `npm run build`             | Production build of all three packages                      |
| `npm run db:migrate -w api` | Create and apply a migration after changing `schema.prisma` |
| `npm run seed:fetch -w api` | Rebuild the seed snapshot from Open Library                 |

## Tests

```bash
npm run db:up     # the API tests need PostgreSQL
npm test
```

- **API** — integration tests send real HTTP requests to the Express app and run against a separate `library_test` database, which the test setup creates and migrates. They cover registration and login, session expiry and logout, the cross-origin check, role and ownership rules, author de-duplication, search, every filter and sort, pagination, favourites, reviews and reply threads, and the seed.
- **Web** — component tests for navigation, permissions and the book forms. See [web/README.md](web/README.md).

### End-to-end tests

Two Playwright journeys drive a real browser against a running stack: browsing and filtering on a phone-sized screen, and signing in, then adding, finding, editing and deleting a book. They are run separately from `npm test`.

```bash
npx playwright install chromium                                   # once
docker compose up --build -d                                      # the app on port 8080
E2E_BASE_URL=http://localhost:8080 npm run test:e2e -w web
```

They sign in with the demo account, using the local values from `.env`.

The API tests use a real database on purpose: the behaviour worth testing (full-text search, unique indexes, cascades, transactions) lives in PostgreSQL and would not be exercised by mocks.

## Project structure

```
shared/   Zod schemas, response types and limits: the API contract in code
api/
  prisma/           schema, migrations, seed snapshot
  scripts/          one-off Open Library fetch
  src/
    config.ts       environment variables, validated at startup
    app.ts          Express app: middleware order and routes
    middleware/     authentication, origin check, rate limit, error handler
    modules/        auth, books, catalog (genres and authors)
    lib/            errors, validation, cursor, search text helpers
    seed/           idempotent seed
  tests/            integration tests
web/      React application
docker/   Dockerfiles, nginx config, API entrypoint
```

## API

All endpoints are under `/api` and exchange JSON.

| Method and path                                            | Access                                   | Purpose                                      |
| ---------------------------------------------------------- | ---------------------------------------- | -------------------------------------------- |
| `GET /api/health`                                          | Public                                   | Liveness check                               |
| `POST /api/auth/register`                                  | Public                                   | Create an account and sign in                |
| `POST /api/auth/login`                                     | Public                                   | Sign in                                      |
| `POST /api/auth/logout`                                    | Public                                   | Sign out                                     |
| `GET /api/auth/me`                                         | Public                                   | Current user, or `null`                      |
| `GET /api/books`                                           | Public                                   | List, search, filter, sort and page          |
| `GET /api/books/:id`                                       | Public                                   | One book                                     |
| `POST /api/books`                                          | Signed in                                | Suggest a book, or add one as a moderator    |
| `PUT /api/books/:id`                                       | Owner until approved, volunteer or admin | Replace a book                               |
| `DELETE /api/books/:id`                                    | Owner until approved, or admin           | Delete a book                                |
| `POST /api/books/:id/approve`                              | Volunteer or admin                       | Approve a suggestion                         |
| `POST /api/books/:id/reject`                               | Volunteer or admin                       | Reject a suggestion, with an optional reason |
| `PUT /api/books/:id/favourite`                             | Signed in                                | Mark a book as a favourite                   |
| `DELETE /api/books/:id/favourite`                          | Signed in                                | Remove it from favourites                    |
| `GET /api/books/:id/reviews`                               | Public                                   | Reviews of a book, each with its replies     |
| `PUT /api/books/:id/reviews/mine`                          | Signed in                                | Write or replace your review                 |
| `DELETE /api/books/:id/reviews/:reviewId`                  | Author or admin                          | Delete a review and its thread               |
| `POST /api/books/:id/reviews/:reviewId/replies`            | Signed in                                | Reply to a review                            |
| `DELETE /api/books/:id/reviews/:reviewId/replies/:replyId` | Author or admin                          | Delete a reply                               |
| `GET /api/genres`                                          | Public                                   | Genres with book counts                      |
| `GET /api/authors`                                         | Public                                   | Author suggestions                           |

`GET /api/books` accepts `q`, `genres` (comma-separated slugs), `authorId`, `yearFrom`, `yearTo`, `mine`, `favourites`, `status`, `sort` (`relevance`, `newest`, `title`, `year`, `rating`), `limit` and `cursor`. It returns `{ items, nextCursor, total }`; pass `nextCursor` back as `cursor` for the next page.

Every error has the same shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Some fields are invalid.",
    "details": [{ "path": "title", "message": "Title is required" }]
  }
}
```

## How it is built

A short tour; the reasoning and trade-offs are in [DECISIONS.md](DECISIONS.md).

- **One contract, two consumers.** Request schemas and response types live in `shared/`. The API validates with them and the web forms use the same schemas, so the two cannot drift.
- **Sessions, not tokens.** Signing in creates a row in PostgreSQL and sets an `httpOnly`, `SameSite=Strict` cookie holding a random token. Only a hash of the token is stored. Signing out deletes the row.
- **One origin.** The browser never calls the API's own address. Vite (development), nginx (Docker) and Vercel (production) each forward `/api`, so there is no CORS and the session cookie is first-party.
- **Search in the database.** A generated `tsvector` column with a GIN index combines title, author names and description with different weights.
- **Seed from a snapshot.** A script collected the books from Open Library once; the result is committed, so seeding is offline and repeatable. The seed only runs into an empty library.

## Deployment

- **API and database: Render.** [`render.yaml`](render.yaml) defines a Docker web service built from `docker/api.Dockerfile` and a managed PostgreSQL database. On each start the container applies pending migrations and then seeds if the library is empty.
- **Web: Vercel.** Builds `web/` and rewrites `/api/*` to the Render service.

Environment variables for the API are documented in [`.env.example`](.env.example) and validated in [`api/src/config.ts`](api/src/config.ts); the API refuses to start if one is missing or malformed.

On Render's free plan the API sleeps after 15 minutes without traffic, so the first request after a quiet period can take about a minute.
