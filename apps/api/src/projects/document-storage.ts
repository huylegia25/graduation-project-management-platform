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

/** Hosted driver: private Supabase Storage bucket, reached only with the backend service key. */
export class SupabaseDocumentStorage implements DocumentStorage {
  private readonly base: string;

  constructor(
    url: string,
    private readonly serviceKey: string,
    private readonly bucket: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.base = `${url.replace(/\/+$/, '')}/storage/v1/object`;
  }

  private target(key: string): string {
    if (!/^[A-Za-z0-9-]+(\/[A-Za-z0-9-]+)*$/.test(key)) {
      throw new Error('Invalid storage key.');
    }
    return `${this.base}/${encodeURIComponent(this.bucket)}/${key}`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceKey}`,
      apikey: this.serviceKey,
      ...extra,
    };
  }

  async put(key: string, bytes: Buffer): Promise<void> {
    const response = await this.fetcher(this.target(key), {
      method: 'POST',
      headers: this.headers({
        'Content-Type': 'application/octet-stream',
        'x-upsert': 'false',
      }),
      body: new Uint8Array(bytes),
    });
    if (!response.ok) {
      throw new Error(`Storage upload failed (${response.status}).`);
    }
  }

  async get(key: string): Promise<Buffer> {
    const response = await this.fetcher(this.target(key), {
      headers: this.headers(),
    });
    if (!response.ok) {
      throw new Error(`Storage download failed (${response.status}).`);
    }
    return Buffer.from(await response.arrayBuffer());
  }

  async remove(key: string): Promise<void> {
    const response = await this.fetcher(this.target(key), {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!response.ok && response.status !== 404) {
      throw new Error(`Storage delete failed (${response.status}).`);
    }
  }
}

export const HOSTED_DEFAULT_MAX_UPLOAD_MIB = 3;

/**
 * Environment upload limit in MiB, or null when only the workflow snapshot limits uploads.
 * Hosted storage defaults to 3 MiB (below the Vercel request body limit);
 * DOCUMENT_MAX_UPLOAD_MIB overrides it for either driver.
 */
export function environmentUploadLimitMiB(
  env: NodeJS.ProcessEnv = process.env,
): number | null {
  const raw = env.DOCUMENT_MAX_UPLOAD_MIB?.trim();
  if (raw) {
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) {
      return value;
    }
  }
  const hosted =
    !env.DOCUMENT_STORAGE_DIR?.trim() &&
    !!env.SUPABASE_URL?.trim() &&
    !!env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return hosted ? HOSTED_DEFAULT_MAX_UPLOAD_MIB : null;
}

export function createDocumentStorage(
  env: NodeJS.ProcessEnv = process.env,
): DocumentStorage {
  const dir = env.DOCUMENT_STORAGE_DIR?.trim();
  if (dir) {
    return new LocalDocumentStorage(dir);
  }
  const url = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (url && key) {
    return new SupabaseDocumentStorage(
      url,
      key,
      env.DOCUMENT_STORAGE_BUCKET?.trim() || 'project-documents',
    );
  }
  return new UnconfiguredDocumentStorage();
}
