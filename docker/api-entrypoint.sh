#!/bin/sh
# Container start: bring the database schema up to date, then start the API.
#
# `migrate deploy` only applies migrations that have not run yet, so it is safe
# on every start. If it fails the container exits instead of serving requests
# against a schema the code does not expect.
#
# Running migrations here suits a single instance. With several instances they
# would belong in a separate release step, so two containers never migrate at
# the same time.
set -e

npx prisma migrate deploy

# exec replaces the shell, so the Node process receives SIGTERM directly and
# can shut down gracefully.
exec node dist/server.js
