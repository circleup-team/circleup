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

function toProtoTimestamp(isoString) {
  const millis = Date.parse(isoString);
  if (!Number.isFinite(millis)) {
    return { seconds: 0, nanos: 0 };
  }
  const seconds = Math.floor(millis / 1000);
  const nanos = (millis % 1000) * 1_000_000;
  return { seconds, nanos };
}

function toProtoAlbum(album) {
  return {
    album_id: album.id,
    group_id: album.groupId,
    name: album.name,
    description: album.description || '',
    created_by: album.createdBy,
    event_id: album.eventId || '',
    item_count: album.itemCount || 0,
    created_at: toProtoTimestamp(album.createdAt),
  };
}

export function createMediaGrpcServer(rulesService, protoPath = config.protoPath, albumsService = null) {
  const serviceDef = loadMediaServiceDefinition(protoPath);
  const server = new grpc.Server();

  const notImplemented = (_call, callback) => {
    callback({
      code: grpc.status.UNIMPLEMENTED,
      message: 'Not implemented yet (planned for B-06+)',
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
      } catch (_err) {
        callback({
          code: grpc.status.INTERNAL,
          message: 'Failed to resolve media rules',
        });
      }
    },

    async GetAlbum(call, callback) {
      if (!albumsService) {
        notImplemented(call, callback);
        return;
      }
      const albumId = call.request?.album_id?.trim() || '';
      if (!albumId) {
        callback({ code: grpc.status.INVALID_ARGUMENT, message: 'album_id is required' });
        return;
      }
      try {
        const album = await albumsService.getAlbum(albumId);
        callback(null, { album: toProtoAlbum(album) });
      } catch (err) {
        if (err?.status === 404) {
          callback({ code: grpc.status.NOT_FOUND, message: err.message });
        } else {
          callback({ code: grpc.status.INTERNAL, message: 'Failed to load album' });
        }
      }
    },

    async ListGroupAlbums(call, callback) {
      if (!albumsService) {
        notImplemented(call, callback);
        return;
      }
      const groupId = call.request?.group_id?.trim() || '';
      if (!groupId) {
        callback({ code: grpc.status.INVALID_ARGUMENT, message: 'group_id is required' });
        return;
      }
      try {
        const { items } = await albumsService.listGroupAlbums(groupId);
        callback(null, { albums: items.map(toProtoAlbum) });
      } catch (_err) {
        callback({ code: grpc.status.INTERNAL, message: 'Failed to list group albums' });
      }
    },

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
