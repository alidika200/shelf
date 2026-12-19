# Decisions

## Architecture & trade-offs

I leaned towards the backend. Both sides are complete, but the extra time went into sessions, access rules, search and tests, because that is where a library application carries its risk.

### Key decisions

- **One API divided by feature, not microservices.** The data is closely connected and this is one small product. A change such as approving a book can update everything in one transaction.
- **The contract lives in code.** The API and the React forms use the same Zod schemas from `shared/`, so a rule changes in one place and a mismatch is a compile error.
- **Database sessions, not JWTs.** With one web client, stateless tokens bought nothing, and refresh tokens would have added a race between browser tabs. The cookie is `httpOnly`, the database stores only a hash of the token, and signing out really ends the session.
- **One origin for the browser.** Vite, nginx and Vercel each forward `/api`, so there is no CORS and the cookie is first-party.
- **Suggested books need approval.** A user's book stays hidden until a volunteer or admin approves it. Anyone who may not see it gets a 404, so its existence is not revealed. Owners cannot edit a book after approval; otherwise a harmless book could be approved and then changed.
- **Access rules live in one file.** The API enforces them and sends the result with each book, so the UI never repeats them.
- **Collections are protected by the database.** A collection can only hold books from the reader's own list, and removing a book there clears it everywhere. Foreign keys enforce this, not only the code.
- **Recommendations are plain scoring, not AI.** A shared author counts for more than a shared genre, and every pick says why it was chosen. With a few hundred books I preferred something I can explain.
- **Search in PostgreSQL.** A weighted full-text index ranks title over author over description and matches a partly typed last word. It needed no extra service.
- **Seed from a saved snapshot.** I kept 283 Open Library books in the repository so the import works offline. On a fresh install, 280 are public and three await review. The import only runs when the library is empty, preserving user edits and deletions across deployments.
- **Tests use a real database.** Search, unique indexes and transactions live in PostgreSQL; mocks would only have tested my assumptions.

### What I would do differently in production

- **Keyset pagination.** Pages use an offset today, so a book added while someone scrolls can repeat or skip an item. The cursor is opaque, so the client would not change.
- **Paid hosting.** On the free plan the API sleeps, and the first visit after a quiet period took about 45 seconds. The free database also expires after 30 days.
- **Migrations as a release step** instead of at container start, once there is more than one instance.
- **Email verification, password reset** and our own storage for cover images.

### Shortcuts I took, and why

- **Render instead of AWS.** I first planned EC2. Render removed certificate and networking work that would not show in the product.
- **Plain CSS instead of Tailwind.** My plan said Tailwind, but the interface was built with plain CSS. I tried converting it on a branch and stopped, because it would have taken testing time and changed nothing a reader can see.
- **Authors are matched by name,** so two authors with the same name merge. Genres come from Open Library and are sometimes odd.
- **Prisma cannot model the search column,** so one wrong line has to be removed by hand from each new migration.
- **`npm audit` flags a dependency of the Prisma command-line tool.** The only fix offered is a release candidate, so I kept the stable version.

## AI usage

I used two coding agents and made the decisions. Claude Code planned with me and built the API, database, Docker and Render setup. Codex reviewed the plan and the backend, then built the React interface and the browser tests. They worked in parallel from a written API contract, and I coordinated between them. The illustrations were made with an image generator.

Where AI was wrong, or I overruled it:

- **JWT refresh rotation** was in the first plan. A review raised the race between tabs, and I switched to sessions.
- **A double click returned a server error.** The code comments claimed simultaneous requests were handled. A later test audit showed they were not: the data was right, but the second request failed. It is fixed and tested.
- **A seed that only worked locally.** The import had a five-second limit, which failed twice on the hosted database.
- **I caught a catalogue mismatch.** Codex called the release complete with 324 books in the seed. I counted 284 on the live site, including one I had added. The original 283 were already there, so the import had skipped the expanded snapshot. I asked Codex to remove the 41 extra titles from the local snapshot and clarify the counts in the README, leaving the live data intact.
- **A pre-release dependency.** Installing Prisma pulled a release candidate. It was caught before use and pinned to the stable version.
- **Passwords measured in characters.** bcrypt reads 72 bytes, so a password with emoji could have been cut short silently. The limit now counts bytes.
- **Tapping a heart made books jump.** Recommendations leave out books you already know, so saving one refreshed the row and pulled it away. People testing the live site noticed; the tests had not. The book now stays in place until the next visit.
- **A blank year became zero** in the first book form. A browser test caught it.
- **Suggestions I rejected:** dropping Vercel, and `express-session`, which stores session IDs unhashed.
