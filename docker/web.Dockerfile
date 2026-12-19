# Web image for the local Docker stack: builds the React app and serves it with
# nginx, which also forwards /api to the API container. In production the same
# two jobs are done by Vercel (static hosting plus a rewrite).
#
#   docker build -f docker/web.Dockerfile -t book-library-web .

FROM node:26-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY api/package.json api/
COPY web/package.json web/
RUN npm ci --workspace shared --workspace web --include-workspace-root

COPY tsconfig.base.json ./
COPY shared shared
COPY web web
RUN npm run build --workspace shared && npm run build --workspace web


FROM nginx:1.29-alpine AS runtime
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
EXPOSE 80
