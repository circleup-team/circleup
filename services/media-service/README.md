# media-service (Node.js + Express)

CircleUp Media Service — Tasks **B-04** (V1 schema + rules `R-MED-1` to `R-MED-4`), **B-05** (MinIO client config + albums CRUD `FR-MED-01`), **B-06** (V2 `thumbnail_key` column, presigned upload URL, confirm upload, 300 px thumbnail generation with `sharp`, thumbnail cleanup on album delete), and **B-07** (list photos, download URL, delete photo, storage usage, admin remove `FR-MED-04` to `06`). Owner: Person B.

## Tech Stack
- **Express 5** (HTTP REST on port `8083`)
- **PostgreSQL** (`pg` + versioned SQL runner `src/migrate.js` for `migrations/V1__init.sql`, `migrations/V2__add_thumbnail_key.sql`, `migrations/V3__user_avatars.sql`)
- **Redis** (`redis` cache for `circleup:media:rules:...` and `circleup:media:album:<albumId>`)
- **MinIO** (`minio` S3-compatible client targeting bucket `circleup-media`)
- **gRPC** (`@grpc/grpc-js` + `@grpc/proto-loader` loading `proto/src/main/proto/media.proto` on port `9083`)

## API Endpoints

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/health` or `/actuator/health` | Public | Health check |
| `GET` | `/api/v1/media/rules/effective` | Authenticated (`X-User-Id`) | Returns effective rules (`ORG > REGION > GLOBAL`) |
| `GET` | `/api/v1/admin/media/rules` | Admin (`X-User-Role: ADMIN`) | Lists all `rules` rows |
| `PUT` | `/api/v1/admin/media/rules/:scope/:scopeId` | Admin (`X-User-Role: ADMIN`) | Creates/replaces a rule row, writes `audit_log`, invalidates Redis cache |
| `POST` | `/api/v1/groups/:groupId/albums` | Authenticated (`X-User-Id`) | Creates an album (enforces `R-MED-1` & `R-MED-3`) |
| `GET` | `/api/v1/groups/:groupId/albums` | Authenticated (`X-User-Id`) | Lists albums in a group with `itemCount` |
| `GET` | `/api/v1/albums/:albumId` | Authenticated (`X-User-Id`) | Gets album metadata (cached in Redis) |
| `PUT` | `/api/v1/albums/:albumId` | Creator or `ADMIN` | Updates album `name` / `description`, invalidates cache |
| `DELETE` | `/api/v1/albums/:albumId` | Creator or `ADMIN` | Deletes album, removes MinIO original and thumbnail objects, invalidates cache |
| `POST` | `/api/v1/groups/:groupId/photos/upload-url` | Authenticated (`X-User-Id`) | Checks `R-MED-1`, `R-MED-2`, `R-MED-4`, and image MIME type; returns MinIO presigned `PUT` URL |
| `POST` | `/api/v1/groups/:groupId/photos/confirm` | Authenticated (`X-User-Id`) | Verifies file in MinIO (`statObject`), checks `R-MED-1`, `R-MED-2`, `R-MED-4`, saves `media_items` row, creates 300 px thumbnail (`thumbs/...`), invalidates album cache |
| `GET` | `/api/v1/albums/:albumId/photos` | Authenticated (`X-User-Id`) | Lists photos in an album with presigned thumbnail URLs |
| `GET` | `/api/v1/photos/:photoId/download-url` | Authenticated (`X-User-Id`) | Returns presigned MinIO `GET` download URL for a photo |
| `DELETE` | `/api/v1/photos/:photoId` | Uploader or `ADMIN` | Deletes photo row, removes MinIO original + thumbnail objects, invalidates album cache |
| `DELETE` | `/api/v1/admin/photos/:photoId` | Admin (`X-User-Role: ADMIN`) | Admin removes a photo, writes `audit_log`, removes MinIO objects, invalidates album cache |
| `GET` | `/api/v1/groups/:groupId/storage` | Authenticated (`X-User-Id`) | Returns `albumCount`, `itemCount`, and `totalBytes` for a group |
| `PUT` | `/api/v1/avatars/me` | Authenticated (`X-User-Id`) | Body is the photo. Checks `R-MED-1` and `R-MED-2` (never more than 20 MB), stores a 320 px square JPEG without metadata, returns its `path` |
| `GET` | `/api/v1/avatars/:userId/:avatarId` | Authenticated (`X-User-Id`) | The profile photo itself |
| `DELETE` | `/api/v1/avatars/me` | Authenticated (`X-User-Id`) | Removes the caller's photo |
| `DELETE` | `/api/v1/media/cache` | Authenticated (`X-User-Id`) | Changes nothing on the server: answers `Clear-Site-Data: "cache"`, so the browser drops the photos and files it kept |

The three avatar routes answer `404` with `FEATURE_PROFILE_PHOTO=false` (`config/feature-flags.env`).

**gRPC RPCs implemented:** `GetRules`, `GetAlbum`, `ListGroupAlbums`, `GetGroupStorageUsage`, `DeleteGroupMedia`.

## Environment Variables

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8083` | Matches `infra/apisix/routes/media.yaml` |
| `GRPC_PORT` | `9083` | gRPC listen port (local dev uses insecure credentials until mTLS setup) |
| `DATABASE_URL` | *(unset)* | Optional full connection string (overrides `MEDIA_DB_*`) |
| `MEDIA_DB_HOST` | `localhost` | Use `postgres` inside Docker |
| `MEDIA_DB_PORT` | `5432` | PostgreSQL port |
| `MEDIA_DB_NAME` | `media_db` | Created by `infra/postgres/init.sql` |
| `MEDIA_DB_USER` | `media_user` | Created by `infra/postgres/init.sql` |
| `MEDIA_DB_PASSWORD` | `""` | Set from `.env` (never commit real secrets) |
| `REDIS_URL` | `redis://localhost:6379` | Use `redis://redis:6379` inside Docker |
| `MEDIA_RULES_CACHE_TTL_SECONDS` | `900` | Default `15m` TTL |
| `MEDIA_ALBUM_CACHE_TTL_SECONDS` | `300` | Default `5m` TTL |
| `MINIO_ENDPOINT` | `localhost` | Use `minio` inside Docker |
| `MINIO_PORT` | `9000` | MinIO S3 API port (`9001` is the web console) |
| `MINIO_USE_SSL` | `false` | Set `true` for TLS MinIO |
| `MINIO_ACCESS_KEY` | `MINIO_ROOT_USER` | Set from `.env` |
| `MINIO_SECRET_KEY` | `MINIO_ROOT_PASSWORD` | Set from `.env` |
| `MINIO_BUCKET` | `circleup-media` | Auto-created on startup if missing |

## Security and Group Service (T-04, CP2)

Like the Java services, media-service only trusts what it can verify:

- **HTTPS for APISIX.** With `CIRCLEUP_CERTS_DIR` set (Docker Compose sets it), the REST port serves HTTPS with the `media-service` certificate and accepts only clients with a certificate from the CircleUp CA (APISIX, and the container health check `src/healthcheck.js`). The `X-User-*` identity headers count only on a connection that presented the APISIX certificate (`src/security/gatewayTrust.js`, the counterpart of `ApisixGatewayTrustVerifier`). Anyone else inside `circleup-net` who sends them gets `401`.
- **mTLS gRPC server.** The gRPC port requires a client certificate issued by the CircleUp CA.
- **Group membership over gRPC.** Group-scoped routes call `GroupService.IsMember` over mTLS (`GROUP_GRPC_HOST`, `GROUP_GRPC_PORT`, `GROUP_GRPC_DEADLINE_MS`). A user who is not in the group gets `403`; if Group Service cannot answer, the route returns `503` and does nothing. Platform admins can still edit or delete albums and delete photos of any group, but cannot read another group's data.
- **Direct chats.** Attachments sent in a chat may also belong to a direct chat, which Group Service does not know. For those, `ChatService.IsDirectParticipant` is asked over mTLS (`CHAT_GRPC_HOST`, `CHAT_GRPC_PORT`, `CHAT_GRPC_DEADLINE_MS`). Albums and their photos may too: `ChatService.GetDirectParticipants` says who the two people are, and whether they can still write to each other, which adding needs.
- **Chat attachments.** `POST /api/v1/groups/{groupId}/chat-attachments?kind=IMAGE|FILE|VOICE` takes the raw bytes. A `VOICE` recording must be WebM, Ogg or MP4 (told from the bytes) and at most 10 MB; 404 with `FEATURE_VOICE_MESSAGES` off. `PUT /api/v1/chat-attachments/{attachmentId}/thumbnail` adds the preview picture of an MP4 or WebM video: a JPEG of at most 2 MB, once, by the uploader. `GET` on the same path answers 404 for files without one.

Without `CIRCLEUP_CERTS_DIR` the service does not start. For a quick run on a laptop without certificates, set `CIRCLEUP_INSECURE_DEV=true`: plain HTTP and gRPC, identity headers are believed from anyone, and membership is **not** checked. Never set it in Docker.

## Run & Test Locally

```powershell
cd services/media-service
npm install
npm test

# Run migrations standalone (requires Postgres running with media_db)
$env:MEDIA_DB_PASSWORD = "<your-local-password>"
npm run migrate

# Start server (runs migrations, connects Redis & MinIO, starts HTTP + gRPC)
# Start the server. Without certificates it needs the insecure dev switch:
$env:CIRCLEUP_INSECURE_DEV = "true"
npm start
```

To run it with TLS like Docker does, point `CIRCLEUP_CERTS_DIR` at `infra/certs` instead (and `GROUP_GRPC_HOST=localhost` with group-service running).
