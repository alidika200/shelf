# Working on Shelf

Shelf uses npm workspaces, Node 26 and PostgreSQL 17. Run commands from the repository root.
See the [README](README.md) for setup and [DECISIONS.md](DECISIONS.md) for the reasoning behind the design.

## Run locally

- For the complete app, run `docker compose up --build` and open <http://localhost:8080>.
- For development, run `npm ci` and copy `.env.example` to `.env` if the file is missing.
  Run `npm run db:up`, `npm run typecheck`, `npm run db:deploy -w api` and `npm run db:seed -w api` in order.
  Start `npm run dev -w api` and `npm run dev -w web` in separate terminals. Open <http://localhost:5173>.
- Both setups use port 3000 for the API. Stop the full stack with `docker compose down` before starting the development servers.

## Follow a change through the stack

1. **Contract** — Define request validation in `shared/src/schemas.ts` and response types in `shared/src/models.ts`.
   Both workspaces import the compiled `@book-library/shared` package. Run `npm run build -w shared` after changing it.
2. **API** — Keep HTTP handling in the routes under `api/src/modules/`. Use `parseWith` for validation and put
   business rules and database operations in the feature's service or policy. Update `api/src/docs/` when the public contract changes.
3. **Web** — Keep requests and TanStack Query options in `web/src/api.ts`. Include the viewer in cache keys for
   personalised results. Use React Hook Form with the shared schemas and plain CSS in `web/src/styles/`.
   Check keyboard navigation, narrow screens and reduced motion for UI changes.

## Preserve Shelf's rules

- Enforce permissions in [books.policy.ts](api/src/modules/books/books.policy.ts). Keep `canSeeBook` and
  `visibleBooksSql` aligned. A hidden suggestion must return 404 on direct lookup and stay out of lists and counts.
  Render book controls from the API's `permissions` flags.
- Removing a book from My books clears its collection memberships. Deleting a collection keeps the books.
  Favourites are independent of reading status.
- Keep browser requests on the relative `/api` path. Vite, nginx and Vercel forward it to Express so session
  cookies stay on the web origin. Keep credentials and session values out of source, logs and commits.
- Add schema changes as new Prisma migrations. Generate them locally with `npm run db:migrate -w api` and review
  the SQL. The seed imports books only into an empty catalogue. Changing the snapshot leaves existing libraries intact.

## Verify the change

| Scope                 | Command                                                                      |
| --------------------- | ---------------------------------------------------------------------------- |
| API integration tests | `npm test -w api`                                                            |
| React component tests | `npm test -w web`                                                            |
| Both suites           | `npm test`                                                                   |
| Browser journeys      | `npm run test:e2e -w web`                                                    |
| Repository checks     | `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run build` |

API tests clear tables in a dedicated PostgreSQL database. Run one suite at a time per database.
For concurrent runs, set `TEST_DATABASE_URL` to a separate disposable local database with `test` in its name.

Playwright changes data on a running, seeded local instance. It defaults to port 5173. For Docker, set
`E2E_BASE_URL` to `http://localhost:8080`. See the [browser test instructions](web/README.md#test).

For permission changes, test both an allowed action and a denied one. For a visibility change, check the
same book through its detail endpoint and catalogue search. See [the moderation tests](api/tests/moderation.test.ts).
