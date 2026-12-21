import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import { config } from '../config.js';

export function loadMediaServiceDefinition(protoPath = config.protoPath) {
  const packageDefinition = protoLoader.loadSync(protoPath, {
    keepCase: true,
    longs: Number,
    enums: String,
    defaults: true,
    oneofs: false,
  });
  return grpc.loadPackageDefinition(packageDefinition).circleup.media.v1.MediaService.service;
}

export function createMediaGrpcServer(rulesService, protoPath = config.protoPath) {
  const serviceDef = loadMediaServiceDefinition(protoPath);
  const server = new grpc.Server();

  const notImplemented = (_call, callback) => {
    callback({
      code: grpc.status.UNIMPLEMENTED,
      message: 'Not implemented yet (planned for B-05+)',
    });
  };

  server.addService(serviceDef, {
    async GetRules(call, callback) {
      try {
        const effective = await rulesService.getEffectiveRules(
          call.request?.org_id || null,
          call.request?.region || null
        );
        callback(null, {
          media_enabled: effective.mediaEnabled,
          max_file_size_mb: effective.maxFileSizeMb,
          max_albums_per_group: effective.maxAlbumsPerGroup,
          max_items_per_album: effective.maxItemsPerAlbum,
        });
      } catch (err) {
        callback({
          code: grpc.status.INTERNAL,
          message: 'Failed to resolve media rules',
        });
      }
    },
    GetAlbum: notImplemented,
    ListGroupAlbums: notImplemented,
    GetGroupStorageUsage: notImplemented,
    DeleteGroupMedia: notImplemented,
  });

  return server;
}

export function startGrpcServer(server, port = config.grpcPort) {
  return new Promise((resolve, reject) => {
    server.bindAsync(
      `0.0.0.0:${port}`,
      grpc.ServerCredentials.createInsecure(),
      (err, boundPort) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(boundPort);
      }
    );
  });
}
