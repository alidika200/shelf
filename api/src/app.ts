import type { HealthResponse } from '@book-library/shared';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { config } from './config.js';
import { docsRouter } from './docs/docs.routes.js';
import { logger } from './lib/logger.js';
import { authenticate } from './middleware/auth.js';
import { errorHandler, routeNotFound } from './middleware/error-handler.js';
import { noStore, verifyOrigin } from './middleware/security.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { booksRouter } from './modules/books/books.routes.js';
import { authorsRouter, genresRouter } from './modules/catalog/catalog.routes.js';
import { preferencesRouter } from './modules/preferences/preferences.routes.js';
import {
  recommendationsRouter,
  relatedBooksRouter,
} from './modules/recommendations/recommendations.routes.js';
import { reviewsRouter } from './modules/reviews/reviews.routes.js';
import {
  bookCollectionsRouter,
  collectionsRouter,
} from './modules/collections/collections.routes.js';
import { bookShelfRouter, shelvesRouter } from './modules/shelves/shelves.routes.js';
import { usersRouter } from './modules/users/users.routes.js';

/**
 * Builds the Express application without starting a listener, so tests can
 * exercise it in-process.
 */
export function createApp(): Express {
  const app = express();

  // Behind Vercel and Render the socket address is the proxy's. Trusting the
  // configured number of hops makes `req.ip` the real client, which the rate
  // limiter keys on. Trusting more hops than exist would let clients spoof it.
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use(helmet());
  if (!config.isTest) app.use(pinoHttp({ logger }));

  // Health check first: it must stay cheap and never touch the database, as
  // the hosting platform calls it constantly.
  app.get('/api/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok' };
    res.json(body);
  });

  // API documentation: `/api/openapi.json` and `/api/docs`.
  app.use('/api', docsRouter);

  app.use('/api', noStore, verifyOrigin, express.json({ limit: '100kb' }), authenticate);

  app.use('/api/auth', authRouter);
  app.use('/api/books/:id/reviews', reviewsRouter);
  app.use('/api/books/:id/shelf', bookShelfRouter);
  app.use('/api/books/:id/collections', bookCollectionsRouter);
  app.use('/api/books/:id/related', relatedBooksRouter);
  app.use('/api/books', booksRouter);
  app.use('/api/genres', genresRouter);
  app.use('/api/authors', authorsRouter);
  app.use('/api/shelves', shelvesRouter);
  app.use('/api/collections', collectionsRouter);
  app.use('/api/recommendations', recommendationsRouter);
  app.use('/api/preferences', preferencesRouter);
  app.use('/api/users', usersRouter);

  app.use(routeNotFound);
  app.use(errorHandler);

  return app;
}
