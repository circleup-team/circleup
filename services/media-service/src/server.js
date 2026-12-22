import http from 'node:http';
import { createAlbumsService } from './albums/albumsService.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { createPool } from './db.js';
import { createMediaGrpcServer, startGrpcServer } from './grpc/mediaGrpcServer.js';
import { runMigrations } from './migrate.js';
import { createMinioClient, createStorageHelper } from './minio.js';
import { createPhotosService } from './photos/photosService.js';
import { connectRedis, createAlbumCache, createRulesCache } from './redis.js';
import { createRulesService } from './rules/rulesService.js';

async function main() {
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
      const helper = createStorageHelper(minioClient, config.minio.bucket);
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
  const albumCache = createAlbumCache(redisClient);
  const rulesService = createRulesService({ pool, cache: rulesCache });
  const albumsService = createAlbumsService({ pool, rulesService, storage, albumCache });
  const photosService = createPhotosService({ pool, rulesService, storage, albumCache });

  const app = createApp({ rulesService, albumsService, photosService });
  const httpServer = http.createServer(app);
  httpServer.listen(config.port, () => {
    console.log(`media-service HTTP listening on port ${config.port}`);
  });

  const grpcServer = createMediaGrpcServer(rulesService, config.protoPath, albumsService, photosService);
  const grpcPort = await startGrpcServer(grpcServer, config.grpcPort);
  console.log(`media-service gRPC listening on port ${grpcPort}`);

  const shutdown = async () => {
    console.log('Shutting down media-service...');
    grpcServer.tryShutdown(() => {});
    httpServer.close();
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
