#!/bin/sh
set -eu

echo "[flowforge-api] Applying Prisma database migrations..."
if [ -x "./node_modules/.bin/prisma" ]; then
  ./node_modules/.bin/prisma migrate deploy --schema=packages/database/prisma/schema.prisma
else
  npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma
fi

echo "[flowforge-api] Database migrations complete. Starting API server..."
exec node apps/api/dist/index.js
