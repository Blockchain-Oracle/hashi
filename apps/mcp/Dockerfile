# Hashi's MCP server (mcp.hashi.cash). Built from the repo root, because it bundles Hashi's own quote engine from
# apps/web/lib into the server:
#
#   docker build -f apps/mcp/Dockerfile -t hashi-mcp .
#
# The runtime image holds the server, the card's bundle and logos, and only the production dependencies
# (the MCP SDK, express, zod, libauth). One `node` process as PID 1, as the unprivileged `node` user.
FROM node:24.11.1-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/mcp/package.json apps/mcp/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=hashi-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@hashi/mcp"
# The engine's source (and the tsconfig that maps its `@/` imports); not the web app itself. The tracker's steps
# (features/activity: steps.ts, progress.ts, chain-reading.ts) are the one piece of the site outside lib the engine uses.
COPY apps/web/tsconfig.json apps/web/
COPY apps/web/lib apps/web/lib
COPY apps/web/features/activity/steps.ts apps/web/features/activity/progress.ts apps/web/features/activity/chain-reading.ts apps/web/features/activity/
COPY apps/mcp apps/mcp
RUN cd apps/mcp && node build.mjs
RUN --mount=type=cache,id=hashi-pnpm-store,target=/pnpm/store \
    pnpm --filter @hashi/mcp deploy --prod --legacy /out

FROM node:24.11.1-bookworm-slim
# Coolify's health check runs curl; the slim image ships without it.
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3401 DATA_DIR=/data
# Swaps started from the card live in /data/swaps (a persistent volume): each file holds that swap's one-time trade
# key, so the folder belongs to the unprivileged user alone. A fresh named volume takes this ownership on first mount.
RUN mkdir -p /data/swaps && chown -R node:node /data && chmod 700 /data /data/swaps
WORKDIR /app
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/mcp/package.json /repo/apps/mcp/server.mjs ./
COPY --from=build --chown=node:node /repo/apps/mcp/dist ./dist
COPY --from=build --chown=node:node /repo/apps/mcp/dist-server ./dist-server
COPY --from=build --chown=node:node /repo/apps/mcp/assets ./assets
USER node
EXPOSE 3401
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3401/health || exit 1
CMD ["node", "server.mjs"]
