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

export function createPublicMinioClient(minioConfig = config.minio) {
  if (!minioConfig?.publicEndPoint) {
    return null;
  }
  return new Client({
    endPoint: minioConfig.publicEndPoint,
    port: minioConfig.publicPort ?? minioConfig.port,
    useSSL: minioConfig.publicUseSSL ?? minioConfig.useSSL,
    accessKey: minioConfig.accessKey,
    secretKey: minioConfig.secretKey,
  });
}

/**
 * Rewrites a presigned URL for the browser: keeps its path and signed query, swaps the internal
 * origin for {@code publicUrl}. "/" gives a same-origin path. null or undefined keeps the URL.
 */
export function toPublicUrl(signedUrl, publicUrl = config.minio.publicUrl) {
  if (publicUrl === null || publicUrl === undefined) return signedUrl;
  const { pathname, search } = new URL(signedUrl);
  return `${String(publicUrl).replace(/\/+$/, '')}${pathname}${search}`;
}

export function createStorageHelper(
  client,
  bucket = config.minio.bucket,
  publicUrl = config.minio.publicUrl,
  presignClient = null
) {
  const signer = presignClient || client;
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
      if (!signer) {
        throw new Error('MinIO storage client is not configured');
      }
      return toPublicUrl(await signer.presignedPutObject(bucket, objectKey, expirySeconds), publicUrl);
    },

    async presignedGetUrl(objectKey, expirySeconds = 600) {
      if (!signer) {
        throw new Error('MinIO storage client is not configured');
      }
      return toPublicUrl(await signer.presignedGetObject(bucket, objectKey, expirySeconds), publicUrl);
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
