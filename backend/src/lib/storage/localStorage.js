import fs from 'node:fs';
import path from 'node:path';

export class LocalStorageProvider {
  constructor(options = {}) {
    this.baseDir = options.baseDir || path.resolve(process.cwd(), 'uploads');
    this.ensureDirectory(this.baseDir);
  }

  ensureDirectory(dirPath) {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
  }

  resolvePath(storageKey) {
    if (!storageKey || typeof storageKey !== 'string') {
      throw new Error('Invalid storage key');
    }
    // Prevent path traversal
    const normalized = path.normalize(storageKey).replace(/^(\.\.(\/|\\|$))+/, '');
    const resolved = path.resolve(this.baseDir, normalized);
    const resolvedBase = path.resolve(this.baseDir);

    if (!resolved.startsWith(resolvedBase + path.sep) && resolved !== resolvedBase) {
      throw new Error('Path traversal detected');
    }
    return resolved;
  }

  async saveFile({ storageKey, buffer }) {
    if (!buffer || !(buffer instanceof Buffer || buffer instanceof Uint8Array)) {
      throw new Error('File buffer is required');
    }
    const fullPath = this.resolvePath(storageKey);
    const parentDir = path.dirname(fullPath);
    this.ensureDirectory(parentDir);

    await fs.promises.writeFile(fullPath, buffer);
    return {
      storageKey,
      sizeBytes: buffer.length,
    };
  }

  createReadStream(storageKey) {
    const fullPath = this.resolvePath(storageKey);
    if (!fs.existsSync(fullPath)) {
      const error = new Error('File not found in storage');
      error.code = 'ENOENT';
      throw error;
    }
    return fs.createReadStream(fullPath);
  }

  async getFileBuffer(storageKey) {
    const fullPath = this.resolvePath(storageKey);
    return await fs.promises.readFile(fullPath);
  }

  async deleteFile(storageKey) {
    try {
      const fullPath = this.resolvePath(storageKey);
      if (fs.existsSync(fullPath)) {
        await fs.promises.unlink(fullPath);
      }
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  async fileExists(storageKey) {
    try {
      const fullPath = this.resolvePath(storageKey);
      return fs.existsSync(fullPath);
    } catch {
      return false;
    }
  }
}

