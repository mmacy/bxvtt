# The bxvtt server and its built web client. The release workflow publishes this image as ghcr.io/mmacy/bxvtt.
# It needs a bxapi, such as the image that deploy/bxapi.Dockerfile builds. See docs/hosting/containers.md.

# The build output is JavaScript and has no native modules, so the build runs once on the builder's platform and
# every target platform copies the result.
FROM --platform=$BUILDPLATFORM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# The install scripts only download development tools, such as cloudflared for `npm run share`.
RUN npm ci --ignore-scripts
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY apps/web apps/web
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:24-slim
LABEL org.opencontainers.image.source="https://github.com/mmacy/bxvtt" \
      org.opencontainers.image.description="bxvtt, a virtual tabletop for the B/X rules" \
      org.opencontainers.image.licenses="MIT AND LicenseRef-OGL-1.0a"
ENV NODE_ENV=production \
    BXVTT_HOST=0.0.0.0 \
    BXVTT_PORT=8660 \
    BXVTT_DATA_DIR=/data
WORKDIR /app
# The server finds the repository root by the package.json that declares workspaces, and reads the version from it.
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/server/package.json apps/server/
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/web/dist apps/web/dist
COPY adventures/*.json adventures/
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8660
# Healthy means the server answers and reaches bxapi.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.BXVTT_PORT ?? 8660) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "apps/server/dist/main.js"]
