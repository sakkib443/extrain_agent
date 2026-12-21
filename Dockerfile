FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
# PORT and HOST: reachable by the reverse proxy. TRUST_PROXY=1: exactly one proxy (Coolify) in front.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4100 TRUST_PROXY=1 DATA_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY --from=build /app/dist ./dist
# Everything that must survive an update lives in /data: mount a persistent volume there.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD wget -qO /dev/null http://127.0.0.1:4100/ || exit 1
CMD ["node", "server/index.ts"]
