# syntax=docker/dockerfile:1
#
# Manual local build:
#   docker build -t hardware-workbench:local .
#   docker run --rm -p 127.0.0.1:5173:5173 \
#     -v "$HOME/hardware-projects:$HOME/hardware-projects" \
#     -e HWB_PROJECT_ROOTS="$HOME/hardware-projects" \
#     -v hwb-config:/data hardware-workbench:local
#
# See docs/workbench/docker.md for Compose, CLI/MCP and limitations.

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS runtime
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates poppler-utils python3 \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
  HOST=0.0.0.0 \
  PORT=5173 \
  HWB_CONFIG_DIR=/data \
  HWB_PROJECT_ROOTS=/projects \
  HOME=/projects \
  PATH=/app/node_modules/.bin:$PATH
COPY --from=build /app /app
RUN chmod -R a+rX /app \
  && mkdir -p /projects /data /app/agent-out /app/.hwb \
  && chown -R node:node /projects /data /app/agent-out /app/.hwb
USER node
EXPOSE 5173
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5173) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["./node_modules/.bin/tsx", "scripts/serve.ts"]
