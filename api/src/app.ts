import type { HealthResponse } from '@book-library/shared';
import express, { type Express } from 'express';

/**
 * Builds the Express application without starting a listener, so tests can
 * exercise it in-process.
 */
export function createApp(): Express {
  const app = express();

  app.get('/api/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok' };
    res.json(body);
  });

  return app;
}
