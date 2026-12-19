# Shelf on the web

Follow the [project setup](../README.md) to start the database and API. Run the commands below from the repository root with Node 26.

## Run locally

```sh
npm ci
npm run build -w shared
npm run dev -w web
```

Open [Shelf](http://localhost:5173). Vite forwards `/api` to port 3000. If you change the browser port, update the API's `WEB_ORIGIN` too. The production build command is `npm run build -w web` and its output goes to `web/dist`.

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

The mobile test scrolls to load another page and checks that filters persist. The second test follows one suggestion from a reader through rejection, correction and volunteer approval. It checks that the approved book becomes public and the reader loses edit access. The test then covers reviews, replies, favourites and an administrator cleaning up the book. Both tests target local instances only.

## Deploy the frontend

Use `web/` as the Vercel project root and include workspace files outside that directory. Set `RENDER_API_ORIGIN` to the Render service's HTTPS origin without a trailing slash or the `/api` path. Set `WEB_ORIGIN` on the API to the public frontend origin.

[vercel.json](./vercel.json) builds the shared package first. Its [API route](https://vercel.com/docs/project-configuration/vercel-json#using-environment-variables-in-routes) forwards `/api/*` to Render and keeps the prefix. Vercel then serves matching static files and falls back to the app's HTML for client-side routes. After publishing, open a book URL directly, sign in, reload, create and delete a test book, then sign out. These steps check routing and cookie handling through the hosted proxy.
