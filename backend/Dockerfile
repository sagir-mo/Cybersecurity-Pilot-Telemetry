FROM node:24-bookworm@sha256:3d27e5c11e5786e309ec3e03f93ae536eb36e6e5eb3714d5eb3300a36157add0 AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
# Build SQLite against the same Debian release used by the runtime.
RUN npm_config_build_from_source=true npm ci --omit=dev && node -e "require('sqlite3')" && npm cache clean --force

FROM node:24-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 PILOT_DB_PATH=/data/telemetry.sqlite
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json server.js database.js ./
COPY public ./public
RUN node -e "require('sqlite3')" && mkdir -p /data && chown node:node /data
USER node
EXPOSE 3001
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=6 CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
