<p align="center">
  <img src="web/public/reader.webp" width="420" alt="A reader and a sleeping cat on a stack of illustrated books">
</p>

<h1 align="center">Shelf</h1>

<p align="center">A shared book library built with React, Node and PostgreSQL.</p>

<p align="center">
  <strong><a href="https://shelf-book-library.vercel.app">Open Shelf</a></strong> &nbsp;·&nbsp;
  <a href="#run-it-with-docker">Quick start</a> &nbsp;·&nbsp;
  <a href="https://shelf-book-library.vercel.app/api/docs">API docs</a> &nbsp;·&nbsp;
  <a href="DECISIONS.md">Design&nbsp;decisions&nbsp;and&nbsp;AI&nbsp;usage</a>
</p>

<p align="center">
  <em>After a quiet period, the <a href="#deployment">live app</a> can take up to a minute to load.</em>
</p>

## What it does

A fresh installation loads 283 books from [Open Library](https://openlibrary.org). Readers can browse 280 immediately. The other three appear in the review queue so you can try moderation.

- Browse a library of books with covers, authors, genres, publication year and description.
- Search by title, author or description. Results are ranked, and the last word you type matches as a prefix, so `harr` finds "Harry Potter".
- Filter by genre, author and year range, and sort by relevance, newest, title, year or rating.
- Create an account and sign in. Signed-in readers get a home page of their own, with the books they are reading, search and recommendations.
- Suggest a book that is missing from the library. Volunteers and administrators approve or reject suggestions, and only approved books appear in the public catalogue.
- Keep track of your reading in **My books**: Want to read, Reading, Read and Favourites. Group books in your own private **collections**.
- Check similar titles while suggesting a book. Add a match to My books without losing the draft. Follow your suggestions, and any feedback on them, in **My suggestions**.
- Find a copy of a book through an Amazon or WorldCat search.
- Discover recommendations on Home and related titles on each approved book page. Choose favourite genres when you join, or skip it. Recommendations learn from those genres and from the books you favourite, read or rate highly, and each one says why it was picked.
- Rate a book from one to five stars with an optional written review, and reply to other people's reviews. Books show their average rating and can be sorted by it.
- Manage who is a volunteer, as an administrator.
- Open a short guide for your role from the **?** button in the header.
- Works on phone, tablet and desktop, and respects the reduced-motion setting.

### Roles

| Who       | Can do                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------- |
| Guest     | Browse, search and filter                                                                                           |
| User      | Suggest books, edit or delete their own until approved, keep My books, collections and favourites, review and reply |
| Volunteer | Also review suggestions, edit any book, publish directly and delete their own books after approval                  |
| Admin     | Also delete any book, review or reply, and choose who is a volunteer                                                |

The rules are enforced by the API. Each book in a response carries `permissions.canEdit` and `permissions.canDelete` for the current viewer, and the UI shows controls from those flags.

## Tech stack

| Part                        | Tools                                                                                                          |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Front end (`web/`)          | React 19, TypeScript, Vite, React Router, TanStack Query, React Hook Form, plain CSS                           |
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

Then open <http://localhost:8080>. The first start builds the images, applies the database migrations and loads the starter library. Allow several minutes the first time; later starts take seconds.

| Service    | Address                            |
| ---------- | ---------------------------------- |
| Web app    | <http://localhost:8080>            |
| API        | <http://localhost:3000/api/health> |
| API docs   | <http://localhost:8080/api/docs>   |
| PostgreSQL | `localhost:5432`                   |

If a port is already in use, set `WEB_PORT`, `API_PORT` or `POSTGRES_PORT`, for example `WEB_PORT=9090 docker compose up --build`.

### Starter accounts (local only)

| Role      | Email                   | Password                 |
| --------- | ----------------------- | ------------------------ |
| Admin     | `admin@example.com`     | `admin-password-123`     |
| Volunteer | `volunteer@example.com` | `volunteer-password-123` |
| User      | `demo@example.com`      | `demo-password-123`      |

The demo user owns 12 of the seeded books, so you can see the difference between your own books and other people's straight away. These passwords are defaults for local use; the hosted app uses different ones set in its environment.

Use `docker compose down` to stop the stack and keep its data. Running `docker compose down --volumes` also deletes the local database, including your changes.

## Run it for development

Use Node 26 (see `.nvmrc`) and Docker for the database. Run these commands from the repository root. If the full Compose stack is running, stop it first to free port 3000.

```bash
npm ci
cp .env.example .env          # only if you do not already have a local .env
npm run db:up                 # PostgreSQL in Docker
npm run typecheck             # build the shared package and generate the Prisma client
npm run db:deploy -w api      # apply migrations
npm run db:seed -w api        # create missing starter accounts and seed an empty library
```

On Windows, use `Copy-Item .env.example .env` for the copy step. Then run `npm run dev -w api` in one terminal and `npm run dev -w web` in another. Open <http://localhost:5173>.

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

Complete the development setup through `npm run typecheck` first. The tests start their own application instances.

```bash
npm run db:up     # the API tests need PostgreSQL
npm test
```

- **API** — Integration tests send HTTP requests to Express and check database state, sessions, concurrent requests and OpenAPI responses. One expected failure records a search limitation. Searching for “catch 22” misses “Catch-22”.
- **Web** — component tests for navigation, permissions, forms, scrolling and animation. See [web/README.md](web/README.md).

PostgreSQL runs the full-text queries, enforces unique indexes and handles transactions. The suite creates and migrates a separate `library_test` database, then clears its tables between tests. Run one suite at a time per test database. For concurrent runs, point `TEST_DATABASE_URL` at a distinct disposable local database whose name contains `test`.

### End-to-end tests

Five Playwright tests run separately from `npm test`. They cover recommendations and related books, mobile filtering, choosing favourite genres, administrator role controls, and one long journey: a book is suggested, rejected with feedback, corrected, approved, added to My books and a collection, reviewed and finally deleted. They need a seeded local stack.

```bash
npx playwright install chromium                                   # once
docker compose up --build -d                                      # the app on port 8080
E2E_BASE_URL=http://localhost:8080 npm run test:e2e -w web
```

The tests use the local reader, volunteer and admin accounts. Keep the seed values in your local `.env` in sync with the accounts in the test stack. The [web guide](web/README.md) includes PowerShell and Chrome instructions.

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
    modules/        auth, books, reviews, shelves, collections,
                    recommendations, preferences, users, catalog
    docs/           OpenAPI document and Swagger UI
    lib/            errors, validation, cursor, search text helpers
    seed/           idempotent seed
  tests/            integration tests
web/      React application
docker/   Dockerfiles, nginx config, API entrypoint
```

## API

All endpoints are under `/api` and exchange JSON. The full reference is at `/api/docs` (Swagger UI) and `/api/openapi.json`. Its request schemas are generated from the same Zod schemas the API validates with. To try an endpoint that needs an account, run **Auth → Sign in** on that page first, and open the page through the web app's address: the API refuses changes sent from any other origin.

| Method and path                                            | Access                                          | Purpose                                           |
| ---------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------- |
| `GET /api/health`                                          | Public                                          | Liveness check                                    |
| `POST /api/auth/register`                                  | Public                                          | Create an account and sign in                     |
| `POST /api/auth/login`                                     | Public                                          | Sign in                                           |
| `POST /api/auth/logout`                                    | Public                                          | Sign out                                          |
| `GET /api/auth/me`                                         | Public                                          | Current user, or `null`                           |
| `GET /api/books`                                           | Public                                          | List, search, filter, sort and page               |
| `GET /api/books/:id`                                       | Public                                          | One book                                          |
| `POST /api/books`                                          | Signed in                                       | Suggest a book, or add one as a moderator         |
| `PUT /api/books/:id`                                       | Owner until approved, volunteer or admin        | Replace a book                                    |
| `DELETE /api/books/:id`                                    | Owner before approval, volunteer owner or admin | Delete a book                                     |
| `POST /api/books/:id/approve`                              | Volunteer or admin                              | Approve a suggestion                              |
| `POST /api/books/:id/reject`                               | Volunteer or admin                              | Reject a suggestion, with an optional reason      |
| `PUT /api/books/:id/favourite`                             | Signed in                                       | Mark a book as a favourite                        |
| `DELETE /api/books/:id/favourite`                          | Signed in                                       | Remove it from favourites                         |
| `PUT /api/books/:id/shelf`                                 | Signed in                                       | Put a book on a shelf, or move it                 |
| `DELETE /api/books/:id/shelf`                              | Signed in                                       | Take it off the shelf and out of every collection |
| `GET /api/shelves`                                         | Signed in                                       | Number of books on each shelf                     |
| `PUT /api/books/:id/collections`                           | Signed in                                       | Choose the collections a book is in               |
| `GET /api/collections`                                     | Signed in                                       | Your collections, with book counts                |
| `POST /api/collections`                                    | Signed in                                       | Create a collection                               |
| `PUT /api/collections/:id`                                 | Its owner                                       | Rename a collection                               |
| `DELETE /api/collections/:id`                              | Its owner                                       | Delete a collection; its books stay in My books   |
| `GET /api/books/:id/related`                               | Public                                          | Books that share authors or genres                |
| `GET /api/recommendations`                                 | Public                                          | Personal picks with reasons, or popular books     |
| `GET /api/preferences`                                     | Signed in                                       | Genres you like                                   |
| `PUT /api/preferences`                                     | Signed in                                       | Choose up to five genres you like                 |
| `GET /api/books/similar`                                   | Signed in                                       | Books with a title like the one being suggested   |
| `GET /api/books/:id/reviews`                               | Public                                          | Reviews of a book, each with its replies          |
| `PUT /api/books/:id/reviews/mine`                          | Signed in                                       | Write or replace your review                      |
| `DELETE /api/books/:id/reviews/:reviewId`                  | Author or admin                                 | Delete a review and its thread                    |
| `POST /api/books/:id/reviews/:reviewId/replies`            | Signed in                                       | Reply to a review                                 |
| `DELETE /api/books/:id/reviews/:reviewId/replies/:replyId` | Author or admin                                 | Delete a reply                                    |
| `GET /api/genres`                                          | Public                                          | Genres with book counts                           |
| `GET /api/authors`                                         | Public                                          | Author suggestions                                |
| `GET /api/users`                                           | Admin                                           | List and search users                             |
| `PUT /api/users/:id/role`                                  | Admin                                           | Make someone a volunteer, or undo it              |

`GET /api/books` accepts `q`, `genres` (comma-separated slugs), `authorId`, `yearFrom`, `yearTo`, `mine`, `favourites`, `shelf`, `collection`, `status`, `sort` (`relevance`, `newest`, `title`, `year`, `rating`), `limit` and `cursor`. It returns `{ items, nextCursor, total }`; pass `nextCursor` back as `cursor` for the next page.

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
- **My books is called `shelf` in the code.** The interface avoids that word because the app itself is called Shelf.
- **Seed from a snapshot.** The repository includes the [Open Library snapshot](api/prisma/data/books.json), so the book import works offline. It runs only when the library is empty. Updating the snapshot leaves existing books, edits and deletions alone.

## Deployment

- **API and database on Render.** [`render.yaml`](render.yaml) defines a Docker web service built from `docker/api.Dockerfile` and a managed PostgreSQL database. The container applies pending migrations on startup. The live site started with all 283 books public, before the review queue existed. Its public count changes as books are published or deleted.
- **Web on Vercel.** Builds `web/` and rewrites `/api/*` to the Render service. Set `RENDER_API_ORIGIN` in Vercel to the HTTPS API origin and `WEB_ORIGIN` in Render to the exact Vercel origin. Omit trailing slashes and paths. See the [web deployment notes](web/README.md#deploy-the-frontend).

Environment variables for the API are documented in [`.env.example`](.env.example) and validated in [`api/src/config.ts`](api/src/config.ts); the API refuses to start if a value is malformed or a required one without a default is missing.

On Render's free plan the API sleeps after 15 minutes without traffic, so the first request after a quiet period can take about a minute.
