import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma no longer reads .env on its own. Local development keeps one .env at
// the repository root; hosted environments provide real environment variables.
if (existsSync('../.env')) process.loadEnvFile('../.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx src/seed/cli.ts',
  },
  datasource: {
    // Read leniently: generating the client (for example in a Docker build)
    // needs no database. Commands that do connect fail clearly if it is unset.
    url: process.env.DATABASE_URL ?? '',
  },
});
