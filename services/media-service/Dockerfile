FROM node:22-alpine

WORKDIR /app/services/media-service

COPY services/media-service/package*.json ./
RUN npm ci --omit=dev

# Keep proto at the same relative path used by src/config.js.
COPY proto/src/main/proto/media.proto /app/proto/src/main/proto/media.proto
COPY services/media-service/migrations ./migrations
COPY services/media-service/src ./src

USER node

EXPOSE 8083 9083

HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=15s \
  CMD wget -q -O /dev/null http://127.0.0.1:8083/health || exit 1

CMD ["node", "src/server.js"]
