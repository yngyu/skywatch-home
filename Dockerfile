FROM node:26.15.1-slim AS base
WORKDIR /app
RUN npm install -g pnpm@12.18.0

FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY tsconfig.server.json tsconfig.client.json vite.config.ts ./
COPY shared ./shared
COPY server ./server
COPY client ./client

RUN pnpm run build

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=8080
ENV DATA_DIR=/data

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile && mkdir -p /data

COPY --from=builder /app/dist ./dist

EXPOSE 8080
VOLUME ["/data"]

CMD ["node", "dist/server/src/index.js"]
