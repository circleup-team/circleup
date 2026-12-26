import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serviceRoot = path.resolve(__dirname, '..');

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const config = {
  serviceName: 'media-service',
  port: parsePositiveInt(process.env.PORT, 8083),
  grpcPort: parsePositiveInt(process.env.GRPC_PORT, 9083),
  database: {
    connectionString: process.env.DATABASE_URL || undefined,
    host: process.env.MEDIA_DB_HOST || 'localhost',
    port: parsePositiveInt(process.env.MEDIA_DB_PORT, 5432),
    database: process.env.MEDIA_DB_NAME || 'media_db',
    user: process.env.MEDIA_DB_USER || 'media_user',
    password: process.env.MEDIA_DB_PASSWORD || '',
  },
  redis: {
    url:
      process.env.REDIS_URL ||
      `redis://${process.env.REDIS_HOST || 'localhost'}:${parsePositiveInt(process.env.REDIS_PORT, 6379)}`,
    rulesTtlSeconds: parsePositiveInt(process.env.MEDIA_RULES_CACHE_TTL_SECONDS, 900),
    albumTtlSeconds: parsePositiveInt(process.env.MEDIA_ALBUM_CACHE_TTL_SECONDS, 300),
  },
  minio: {
    endPoint: process.env.MINIO_ENDPOINT || 'localhost',
    port: parsePositiveInt(process.env.MINIO_PORT, 9000),
    useSSL: process.env.MINIO_USE_SSL === 'true',
    accessKey: process.env.MINIO_ACCESS_KEY || process.env.MINIO_ROOT_USER || '',
    secretKey: process.env.MINIO_SECRET_KEY || process.env.MINIO_ROOT_PASSWORD || '',
    bucket: process.env.MINIO_BUCKET || 'circleup-media',
    // Where browsers reach MinIO. Presigned URLs are signed for the internal endpoint
    // (e.g. http://minio:9000), which a phone cannot resolve and an HTTPS page may not call.
    // "/" returns same-origin paths (/circleup-media/...) that APISIX and the Vite dev proxy
    // forward to MinIO with the signed Host; a URL such as https://gateway:9443 is used as the
    // base instead. Unset keeps the URL MinIO signed.
    publicUrl: process.env.MINIO_PUBLIC_URL ?? null,
    // Optional separate public MinIO endpoint used to sign Host-bound S3v4 presigned URLs directly.
    publicEndPoint: process.env.MINIO_PUBLIC_ENDPOINT || '',
    publicPort: parsePositiveInt(process.env.MINIO_PUBLIC_PORT, parsePositiveInt(process.env.MINIO_PORT, 9000)),
    publicUseSSL:
      process.env.MINIO_PUBLIC_USE_SSL !== undefined
        ? process.env.MINIO_PUBLIC_USE_SSL === 'true'
        : process.env.MINIO_USE_SSL === 'true',
  },
  // config/feature-flags.env; on when unset.
  profilePhotoEnabled: process.env.FEATURE_PROFILE_PHOTO !== 'false',
  chatPhotosEnabled: process.env.FEATURE_CHAT_PHOTOS !== 'false',
  chatFilesEnabled: process.env.FEATURE_CHAT_FILES !== 'false',
  chatVoiceEnabled: process.env.FEATURE_VOICE_MESSAGES !== 'false',
  // C-01 certificates: HTTPS for APISIX, mTLS gRPC server and Group Service client.
  certsDir: process.env.CIRCLEUP_CERTS_DIR || '',
  // Only for running on a laptop without certificates: plain HTTP, plaintext gRPC, X-User-*
  // headers believed from anyone and no group membership check. Never set it in Docker.
  insecureDev: process.env.CIRCLEUP_INSECURE_DEV === 'true',
  groupService: {
    host: process.env.GROUP_GRPC_HOST || 'group-service',
    port: parsePositiveInt(process.env.GROUP_GRPC_PORT, 9087),
    deadlineMs: parsePositiveInt(process.env.GROUP_GRPC_DEADLINE_MS, 3000),
  },
  chatService: {
    host: process.env.CHAT_GRPC_HOST || 'chat-service',
    port: parsePositiveInt(process.env.CHAT_GRPC_PORT, 9088),
    deadlineMs: parsePositiveInt(process.env.CHAT_GRPC_DEADLINE_MS, 3000),
  },
  migrationsDir: path.join(serviceRoot, 'migrations'),
  protoPath: path.resolve(serviceRoot, '../../proto/src/main/proto/media.proto'),
  groupProtoPath: path.resolve(serviceRoot, '../../proto/src/main/proto/group.proto'),
  chatProtoPath: path.resolve(serviceRoot, '../../proto/src/main/proto/chat.proto'),
};
