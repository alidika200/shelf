# API image. Build from the repository root:
#   docker build -f docker/api.Dockerfile -t book-library-api .
#
# Two stages: the first compiles TypeScript with the full toolchain, the second
# holds only production dependencies and compiled output.

FROM node:26-alpine AS build
WORKDIR /app

# Manifests first, so the dependency layer is reused until they change. All
# workspace manifests are needed because they share one lockfile.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY api/package.json api/
COPY web/package.json web/
RUN npm ci --workspace shared --workspace api --include-workspace-root

COPY tsconfig.base.json ./
COPY shared shared
COPY api api
# Generating the Prisma client needs no database, so the build takes no secrets.
RUN npm run build --workspace shared && npm run build --workspace api


FROM node:26-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY api/package.json api/
COPY web/package.json web/
RUN npm ci --omit=dev --workspace shared --workspace api && npm cache clean --force

COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/api/dist api/dist
# Migrations, the Prisma config and the seed snapshot are read at start-up.
COPY api/prisma api/prisma
COPY api/prisma.config.ts api/
COPY docker/api-entrypoint.sh /usr/local/bin/api-entrypoint.sh
RUN chmod +x /usr/local/bin/api-entrypoint.sh

# Do not run as root.
USER node
WORKDIR /app/api
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --start-interval=3s --retries=3 \
  CMD node -e "fetch('http://localhost:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

ENTRYPOINT ["api-entrypoint.sh"]
