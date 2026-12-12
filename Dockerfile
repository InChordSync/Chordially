# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e
#
# Chordially API production image. Build context: the repository root.
#
#   docker build -t chordially-api:<git-sha> .
#
# Run by deploy/production/compose.yaml, which also uses this image for `prisma migrate deploy` (the `migrate` service).
#
# Why a filtered install and not `pnpm deploy`: `pnpm --filter @chordially/api deploy --legacy` fails with
# ERR_PNPM_CATALOG_ENTRY_NOT_FOUND_FOR_SPEC (rollup-next), so the image installs and builds only the API and the
# workspace packages it requires at runtime.

# Base image and Dockerfile frontend are pinned by digest so that a rebuild of a commit starts from the same bases;
# Dependabot (.github/dependabot.yml) proposes updates of both as reviewable pull requests.
FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS node-base

FROM node-base AS build
ENV CI=true \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH
# Prisma's engine needs OpenSSL; generate the client on the same base as the runtime so the engine target matches.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# pnpm version comes from package.json "packageManager" (pnpm@10.6.5).
RUN corepack enable
WORKDIR /app
COPY . .
# Only the API and the workspace packages it depends on (contracts, extension-sdk, extension-math, content-tools,
# assessment-core, mastery-engine). `apps/api build` runs `prisma generate` then bundles src/main.ts with tsup.
RUN pnpm install --frozen-lockfile --filter "@chordially/api..." \
 && pnpm --filter "@chordially/api^..." run build \
 && pnpm --filter @chordially/api run build

FROM node-base AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    NO_COLOR=1 \
    PORT=3000
# The bundle (dist/main.js) requires the workspace packages and npm dependencies at runtime, so node_modules is kept.
# It still contains dev tooling (tsup, vitest, the Prisma CLI). The Prisma CLI is needed for `migrate deploy`;
# a production-only image is a future improvement.
COPY --from=build /app /app
WORKDIR /app/apps/api
# Files stay root-owned and read-only to the process; it runs as the image's unprivileged `node` user (uid 1000).
USER node
EXPOSE 3000
# Exec form: node is PID 1's child under `init: true` (compose) and receives SIGTERM; Nest shutdown hooks are enabled.
CMD ["node", "dist/main.js"]
