FROM node:20-alpine AS base

RUN apk add --no-cache ffmpeg libc6-compat make g++ python3 \
  && corepack enable \
  && corepack prepare pnpm@10.12.1 --activate

WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY docs-site/package.json docs-site/package.json
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm build

FROM base AS runtime
ENV HOST_API=0.0.0.0 \
  ALLOW_REMOTE_API=true \
  PORT_API=5174 \
  PORT_WEB=5173 \
  DATA_DIR=/app/data

COPY --from=build /app /app

EXPOSE 5173 5174
VOLUME ["/app/data"]

CMD ["pnpm", "dev:docker"]
