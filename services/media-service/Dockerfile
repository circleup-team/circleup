FROM node:22-alpine

WORKDIR /app/services/media-service

COPY services/media-service/package*.json ./
RUN npm ci --omit=dev

# Keep proto at the same relative path used by src/config.js.
COPY proto/src/main/proto/media.proto /app/proto/src/main/proto/media.proto
# group.proto: mTLS client of Group Service (IsMember) for group membership checks.
COPY proto/src/main/proto/group.proto /app/proto/src/main/proto/group.proto
# chat.proto: mTLS client of Chat Service (IsDirectParticipant) for attachments of direct chats.
COPY proto/src/main/proto/chat.proto /app/proto/src/main/proto/chat.proto
COPY services/media-service/migrations ./migrations
COPY services/media-service/src ./src

USER node

EXPOSE 8083 9083

HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=15s \
  CMD ["node", "src/healthcheck.js"]

CMD ["node", "src/server.js"]
