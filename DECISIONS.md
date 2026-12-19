# Decisions

## Architecture & trade-offs

I focused more on the backend, because a library depends on its rules: who can see, change and approve each book.

### Key decisions

- **One API divided by feature, not microservices.** The data is closely connected, so one change can update everything in a single transaction.
- **Shared validation.** The API and the React forms use the same Zod schemas, so a rule changes in one place.
- **Database sessions, not JWTs.** With one web client, tokens added complexity without a benefit. Signing out really ends the session, and only a hash of the session token is stored.
- **Suggested books need approval.** A pending book returns a 404 to anyone who may not see it. Owners cannot edit a book after approval, or a harmless book could be approved and then changed.
- **The database enforces the important rules,** such as one review per reader and collections that hold only the reader's own books.
- **PostgreSQL handles search,** with ranking and partial words. It needed no extra service.
- **Recommendations are plain scoring, not AI.** Every pick says why it was chosen, and I can explain it.
- **Tests use a real database,** because search, unique rules and transactions live there.

### What I would do differently in production

- Pay for hosting. On the free plan, the first visit after a quiet period took about 45 seconds.
- Use keyset pagination, so books added while someone scrolls are not repeated or skipped.
- Run migrations as a release step instead of when the container starts.
- Add email verification and password reset.

### Shortcuts I took, and why

- **Render instead of AWS.** It removed certificate and networking work that would not show in the product.
- **Plain CSS instead of the Tailwind I had planned.** The interface was built without it, and converting it would have taken testing time without changing what readers see.
- **Authors are matched by name,** so two authors with the same name merge.
- **One known search gap:** "catch 22" does not find "Catch-22". A test records it.

## AI usage

Claude Code planned with me and built the API, database, Docker and Render setup. Codex reviewed the plan and the backend, then built most of the React interface and the browser tests. They worked from a written API contract, and I made the decisions and coordinated between them. An image generator made the illustrations.

Where AI was wrong, or I overruled it:

- **JWT refresh tokens** were in the first plan. A review showed that two open tabs could sign a user out, so I switched to sessions.
- **A double click returned a server error,** although the code comments said it was handled. A test audit found it.
- **Passwords were limited by characters, not bytes.** bcrypt only reads 72 bytes, so a long password with emoji could have been cut short silently. A review caught it, and the limit now counts bytes.
- **The seed worked locally but failed twice on the hosted database,** because of a five-second limit.
- **I caught a catalogue mismatch.** Codex called the release complete with 324 books in the seed, but I counted 284 on the live site, including one I had added. I had the 41 extra titles removed and the counts corrected.
- **Tapping a heart made recommended books jump away.** People testing the live site noticed; the tests had not.
- **I rejected** dropping Vercel, and a session library that stores session IDs unhashed.
