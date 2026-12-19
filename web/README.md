# Shelf on the web

Follow the [project setup](../README.md) to start the database and API. Run the commands below from the repository root with Node 26.

## Run locally

```sh
npm ci
npm run build -w shared
npm run dev -w web
```

Open [Shelf](http://localhost:5173). Vite forwards `/api` to port 3000. If you change the browser port, update the API's `WEB_ORIGIN` too. The production build command is `npm run build -w web` and its output goes to `web/dist`.

The homepage is at `/`. The six illustrated genres link directly to the catalog at `/library`. Older search and filter links such as `/?q=moby` redirect to the same results. Recently added shows up to six books from the first public page, skipping titles already in the recommendation row. Surprise me picks a title from that page without a second list request.

## Reading and contributing

- **Recommendations** show up to six picks. Home shows Discover something new until the API finds personal matches from favourites, shelves and reviews. Approved book pages show related titles under You might also like. Both rows disappear when the API returns no matches or is unavailable.
- **My shelves** at `/shelves` tracks a reader’s private reading status. Choose Want to read, Reading or Read on a card or book page. A book can be on one shelf at a time. Removing it leaves favourites unchanged.
- **My books** lists the books the reader contributed. When a reader suggests a title, a 400 ms pause triggers a similar-title lookup. Readers can shelve a match without losing their draft. A failed lookup leaves the form usable.
- **People** at `/people` is for administrators. Search by name or email, choose User or Volunteer and confirm the change. Administrator accounts have fixed roles. On small screens the account menu contains these links.

## Test

Run `npm test -w web` for component tests with simulated responses. They cover form validation, navigation, pagination, private favourites, rating changes and permission-dependent controls.

For browser tests, start a seeded local instance. In the root `.env`, set `SEED_DEMO_PASSWORD`, `SEED_VOLUNTEER_PASSWORD` and `SEED_ADMIN_PASSWORD` to the values used when seeding. Set the corresponding email variables if you changed any account addresses.

```sh
npx playwright install chromium
npm run test:e2e -w web
```

Playwright defaults to the Vite address. For [Docker Compose](http://localhost:8080), set `E2E_BASE_URL` in the terminal before running the tests.

```sh
E2E_BASE_URL=http://localhost:8080 npm run test:e2e -w web
```

In PowerShell, run `$env:E2E_BASE_URL = 'http://localhost:8080'` and then `npm run test:e2e -w web`. For an installed copy of Chrome, set `PLAYWRIGHT_CHANNEL` to `chrome` in place of installing Chromium.

The four local browser tests cover recommendations and related titles, mobile navigation and filtering, an administrator searching People and cancelling a role change, and a reader suggesting a title. The last journey checks similar titles, rejection, correction, approval, shelf changes across reloads, reviews, replies, favourites and admin cleanup. Component tests simulate confirmed role changes so browser tests leave the seed accounts unchanged.

## Deploy the frontend

Use `web/` as the Vercel project root and include workspace files outside that directory. Set `RENDER_API_ORIGIN` to the Render service's HTTPS origin without a trailing slash or the `/api` path. Set `WEB_ORIGIN` on the API to the public frontend origin.

[vercel.json](./vercel.json) builds the shared package first. Its [API route](https://vercel.com/docs/project-configuration/vercel-json#using-environment-variables-in-routes) forwards `/api/*` to Render and keeps the prefix. Vercel then serves matching static files and falls back to the app's HTML for client-side routes. After publishing, open a book URL directly, sign in, reload, create and delete a test book, then sign out. These steps check routing and cookie handling through the hosted proxy.
