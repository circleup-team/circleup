import { createAlbumsService } from './albums/albumsService.js';
import { createApp } from './app.js';
import { createAvatarsService } from './avatars/avatarsService.js';
import { createChatAttachmentsService } from './chatAttachments/chatAttachmentsService.js';
import { config } from './config.js';
import { createPool } from './db.js';
import { createMediaGrpcServer, startGrpcServer } from './grpc/mediaGrpcServer.js';
import { runMigrations } from './migrate.js';
import { createMinioClient, createPublicMinioClient, createStorageHelper } from './minio.js';
import { createPhotosService } from './photos/photosService.js';
import { connectRedis, createAlbumCache, createRulesCache } from './redis.js';
import { createRulesService } from './rules/rulesService.js';
import { createSecurityRuntime } from './security/runtime.js';

async function main() {
  const security = createSecurityRuntime(config);
  const pool = createPool();
  const executed = await runMigrations(pool);
  console.log(
    executed.length > 0
      ? `Applied migrations: ${executed.join(', ')}`
      : 'Database schema is up to date.'
  );

  let redisClient = null;
  try {
    redisClient = await connectRedis();
    console.log(`Connected to Redis at ${config.redis.url}`);
  } catch (err) {
    console.warn(`Redis unavailable at startup (${err.message}); continuing without cache.`);
  }

  let storage = createStorageHelper(null);
  if (config.minio.accessKey && config.minio.secretKey) {
    try {
      const minioClient = createMinioClient();
      const presignClient = createPublicMinioClient(config.minio);
      const helper = createStorageHelper(
        minioClient,
        config.minio.bucket,
        config.minio.publicUrl,
        presignClient
      );
      await helper.ensureBucket();
      storage = helper;
      console.log(`Connected to MinIO at ${config.minio.endPoint}:${config.minio.port} (bucket: ${config.minio.bucket})`);
    } catch (err) {
      console.warn(`MinIO unavailable at startup (${err.message}); continuing without object storage.`);
    }
  } else {
    console.warn('MinIO credentials not set; continuing without object storage.');
  }

  const rulesCache = createRulesCache(redisClient);
  if (executed.length > 0) {
    await rulesCache.invalidate('GLOBAL', 'GLOBAL');
  }
  const albumCache = createAlbumCache(redisClient);
  const rulesService = createRulesService({ pool, cache: rulesCache });
  const albumsService = createAlbumsService({ pool, rulesService, storage, albumCache });
  const photosService = createPhotosService({ pool, rulesService, storage, albumCache });
  const avatarsService = config.profilePhotoEnabled
    ? createAvatarsService({ pool, rulesService, storage })
    : null;
  const chatAttachmentsService =
    config.chatPhotosEnabled || config.chatFilesEnabled || config.chatVoiceEnabled
      ? createChatAttachmentsService({
          pool,
          rulesService,
          storage,
          photosEnabled: config.chatPhotosEnabled,
          filesEnabled: config.chatFilesEnabled,
          voiceEnabled: config.chatVoiceEnabled,
        })
      : null;

  const app = createApp({
    rulesService,
    albumsService,
    photosService,
    avatarsService,
    chatAttachmentsService,
    gatewayTrust: security.gatewayTrust,
    groupAccess: security.groupAccess,
    chatAccess: security.chatAccess,
  });
  const httpServer = security.createHttpServer(app);
  httpServer.listen(config.port, () => {
    console.log(`media-service ${security.tls ? 'HTTPS' : 'HTTP'} listening on port ${config.port}`);
  });

  const grpcServer = createMediaGrpcServer(
    rulesService,
    config.protoPath,
    albumsService,
    photosService,
    avatarsService
  );
  const grpcPort = await startGrpcServer(grpcServer, config.grpcPort, security.tls);
  console.log(`media-service gRPC (${security.tls ? 'mTLS' : 'plaintext'}) listening on port ${grpcPort}`);

  const shutdown = async () => {
    console.log('Shutting down media-service...');
    grpcServer.tryShutdown(() => {});
    httpServer.close();
    security.close();
    if (redisClient?.isOpen) {
      await redisClient.quit();
    }
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start media-service:', err);
  process.exit(1);
});
