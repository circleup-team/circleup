FROM node:22-alpine

WORKDIR /app/services/expense-service

COPY services/expense-service/package*.json ./
RUN npm ci --omit=dev

# Keep proto at the same relative path used by src/config.js.
COPY proto/src/main/proto/expense.proto /app/proto/src/main/proto/expense.proto
# group.proto: mTLS client of Group Service (IsMember) for group membership checks.
COPY proto/src/main/proto/group.proto /app/proto/src/main/proto/group.proto
COPY services/expense-service/migrations ./migrations
COPY services/expense-service/src ./src

USER node

EXPOSE 8086 9086

HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=15s \
  CMD node -e "require('https').get({host:'127.0.0.1',port:8086,path:'/health',rejectUnauthorized:false},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "src/server.js"]
