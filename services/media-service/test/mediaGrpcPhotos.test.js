import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import { config } from '../src/config.js';
import { createMediaGrpcServer, startGrpcServer } from '../src/grpc/mediaGrpcServer.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';

describe('mediaGrpcServer storage and group delete RPCs', () => {
  it('serves GetGroupStorageUsage and DeleteGroupMedia', async () => {
    const fakePhotos = {
      async getGroupStorageUsage(groupId) {
        return { groupId, albumCount: 2, itemCount: 5, totalBytes: 12345 };
      },
      async deleteGroupMedia(_groupId) {
        return { deletedAlbumsCount: 2, deletedItemsCount: 5 };
      },
    };

    const server = createMediaGrpcServer({}, config.protoPath, null, fakePhotos);
    const port = await startGrpcServer(server, 0);

    const def = protoLoader.loadSync(config.protoPath, { keepCase: true, longs: Number, defaults: true });
    const MediaClient = grpc.loadPackageDefinition(def).circleup.media.v1.MediaService;
    const client = new MediaClient(`127.0.0.1:${port}`, grpc.credentials.createInsecure());

    try {
      const usage = await new Promise((resolve, reject) => {
        client.GetGroupStorageUsage({ group_id: GROUP_ID }, (err, res) => (err ? reject(err) : resolve(res)));
      });
      assert.deepEqual(usage, {
        group_id: GROUP_ID,
        album_count: 2,
        item_count: 5,
        total_bytes: 12345,
      });

      const deleted = await new Promise((resolve, reject) => {
        client.DeleteGroupMedia({ group_id: GROUP_ID }, (err, res) => (err ? reject(err) : resolve(res)));
      });
      assert.deepEqual(deleted, {
        deleted_albums_count: 2,
        deleted_items_count: 5,
      });

      await assert.rejects(
        () =>
          new Promise((resolve, reject) => {
            client.GetGroupStorageUsage({ group_id: '' }, (err, res) => (err ? reject(err) : resolve(res)));
          }),
        (err) => err.code === grpc.status.INVALID_ARGUMENT
      );
    } finally {
      client.close();
      await new Promise((resolve) => server.tryShutdown(resolve));
    }
  });
});
