import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import {
  CodedServiceUnavailableException,
  ERROR_CODES,
} from '../common/error-codes.js';

export const DOCUMENT_STORAGE = Symbol('DOCUMENT_STORAGE');

/** Private object storage for final documents. Keys are opaque and never client-supplied. */
export interface DocumentStorage {
  put(key: string, bytes: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export const newStorageKey = (
  universityId: string,
  projectId: string,
): string => `${universityId}/${projectId}/${randomUUID()}`;

/** Development driver: files below one private directory (never served statically). */
export class LocalDocumentStorage implements DocumentStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    const full = resolve(join(this.root, key));
    if (!full.startsWith(this.root + sep)) {
      throw new Error('Invalid storage key.');
    }
    return full;
  }

  async put(key: string, bytes: Buffer): Promise<void> {
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes, { flag: 'wx' });
  }

  get(key: string): Promise<Buffer> {
    return readFile(this.path(key));
  }

  remove(key: string): Promise<void> {
    return rm(this.path(key), { force: true });
  }
}

/** Fail-closed stand-in when no storage is configured (for example serverless hosting). */
export class UnconfiguredDocumentStorage implements DocumentStorage {
  private fail(): never {
    throw new CodedServiceUnavailableException(
      ERROR_CODES.STORAGE_NOT_CONFIGURED,
    );
  }
  put(): Promise<void> {
    return this.fail();
  }
  get(): Promise<Buffer> {
    return this.fail();
  }
  remove(): Promise<void> {
    return this.fail();
  }
}

export function createDocumentStorage(
  env: NodeJS.ProcessEnv = process.env,
): DocumentStorage {
  const dir = env.DOCUMENT_STORAGE_DIR?.trim();
  return dir
    ? new LocalDocumentStorage(dir)
    : new UnconfiguredDocumentStorage();
}
