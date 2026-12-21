# syntax=docker/dockerfile:1
FROM node:22-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.backend.json vite.config.ts index.html ./
COPY public ./public
COPY scripts ./scripts
COPY fixtures ./fixtures
COPY src ./src

RUN npm run build && npm run zip:extension

FROM node:22-slim AS runner

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/fixtures ./fixtures
COPY --from=builder /app/scripts/backup-db.mjs ./scripts/backup-db.mjs
COPY --from=builder /app/scripts/migrate-sqlite-to-pg.mjs ./scripts/migrate-sqlite-to-pg.mjs

RUN mkdir -p /app/data

EXPOSE 4311

CMD ["node", "dist/backend/backend/index.js"]
