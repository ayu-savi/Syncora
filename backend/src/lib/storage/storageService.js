import { env } from '../../config/env.js';
import { LocalStorageProvider } from './localStorage.js';
import { S3StorageProvider } from './s3Storage.js';

let activeProvider = null;

export function createStorageProviderFromEnv(config = env) {
  if (config.STORAGE_DRIVER === 's3') {
    return new S3StorageProvider({
      bucket: config.S3_BUCKET,
      region: config.S3_REGION,
      endpoint: config.S3_ENDPOINT || undefined,
      accessKeyId: config.S3_ACCESS_KEY_ID,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    });
  }
  return new LocalStorageProvider();
}

export function getStorageProvider() {
  if (!activeProvider) {
    activeProvider = createStorageProviderFromEnv();
  }
  return activeProvider;
}

export function setStorageProvider(provider) {
  activeProvider = provider;
}

export function resetStorageProvider() {
  activeProvider = null;
}
