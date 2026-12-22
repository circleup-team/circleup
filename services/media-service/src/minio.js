import { Client } from 'minio';
import { config } from './config.js';

export function createMinioClient(minioConfig = config.minio) {
  return new Client({
    endPoint: minioConfig.endPoint,
    port: minioConfig.port,
    useSSL: minioConfig.useSSL,
    accessKey: minioConfig.accessKey,
    secretKey: minioConfig.secretKey,
  });
}

export function createStorageHelper(client, bucket = config.minio.bucket) {
  return {
    bucket,

    async ensureBucket() {
      if (!client) return false;
      const exists = await client.bucketExists(bucket);
      if (!exists) {
        await client.makeBucket(bucket);
      }
      return true;
    },

    async removeObjects(objectKeys) {
      if (!client || !Array.isArray(objectKeys) || objectKeys.length === 0) {
        return 0;
      }
      await client.removeObjects(bucket, objectKeys);
      return objectKeys.length;
    },

    async presignedPutUrl(objectKey, expirySeconds = 600) {
      if (!client) {
        throw new Error('MinIO storage client is not configured');
      }
      return client.presignedPutObject(bucket, objectKey, expirySeconds);
    },

    async presignedGetUrl(objectKey, expirySeconds = 600) {
      if (!client) {
        throw new Error('MinIO storage client is not configured');
      }
      return client.presignedGetObject(bucket, objectKey, expirySeconds);
    },

    async statObject(objectKey) {
      if (!client) {
        throw new Error('MinIO storage client is not configured');
      }
      return client.statObject(bucket, objectKey);
    },

    async getObjectBuffer(objectKey) {
      if (!client) {
        throw new Error('MinIO storage client is not configured');
      }
      const stream = await client.getObject(bucket, objectKey);
      const chunks = [];
      for await (const chunk of stream) {
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    },

    async putObjectBuffer(objectKey, buffer, contentType) {
      if (!client) {
        throw new Error('MinIO storage client is not configured');
      }
      await client.putObject(bucket, objectKey, buffer, buffer.length, {
        'Content-Type': contentType,
      });
      return objectKey;
    },
  };
}
