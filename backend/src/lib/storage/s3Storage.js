import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

export class S3StorageProvider {
  constructor(options = {}) {
    if (!options.bucket) {
      throw new Error('S3 bucket name is required');
    }
    this.bucket = options.bucket;
    this.region = options.region || 'us-east-1';

    const clientConfig = {
      region: this.region,
      credentials:
        options.accessKeyId && options.secretAccessKey
          ? {
              accessKeyId: options.accessKeyId,
              secretAccessKey: options.secretAccessKey,
            }
          : undefined,
    };

    if (options.endpoint) {
      clientConfig.endpoint = options.endpoint;
      clientConfig.forcePathStyle = true;
    }

    this.client = options.client || new S3Client(clientConfig);
  }

  normalizeKey(storageKey) {
    if (!storageKey || typeof storageKey !== 'string') {
      throw new Error('Invalid storage key');
    }
    const clean = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
    if (clean.includes('..')) {
      throw new Error('Path traversal detected');
    }
    return clean;
  }

  async saveFile({ storageKey, buffer, mimeType }) {
    if (!buffer || !(buffer instanceof Buffer || buffer instanceof Uint8Array)) {
      throw new Error('File buffer is required');
    }
    const key = this.normalizeKey(storageKey);

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: mimeType || 'application/octet-stream',
      }),
    );

    return {
      storageKey: key,
      sizeBytes: buffer.length,
    };
  }

  async createReadStream(storageKey) {
    const key = this.normalizeKey(storageKey);
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
    return response.Body;
  }

  async getFileBuffer(storageKey) {
    const stream = await this.createReadStream(storageKey);
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async deleteFile(storageKey) {
    const key = this.normalizeKey(storageKey);
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
    } catch (err) {
      if (err?.name !== 'NoSuchKey' && err?.$metadata?.httpStatusCode !== 404) {
        throw err;
      }
    }
  }

  async fileExists(storageKey) {
    const key = this.normalizeKey(storageKey);
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
      return true;
    } catch {
      return false;
    }
  }
}
