import { createApp } from './app.js';
import { config } from './config.js';
import { prisma } from './db.js';
import { logger } from './lib/logger.js';
import { seedDatabase } from './seed/seed.js';

if (config.seedOnStart) {
  const result = await seedDatabase();
  logger.info(result, result.seeded ? 'Seeded the starter library' : 'Seed skipped: books exist');
}

const server = createApp().listen(config.port, () => {
  logger.info(`API listening on port ${config.port}`);
});

// Hosting platforms send SIGTERM before replacing a container. Finish the
// requests in flight, then release database connections, then exit.
function shutdown(signal: string): void {
  logger.info(`${signal} received, shutting down`);
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
