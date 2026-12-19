import { describe, expect, it } from 'vitest';
import {
  createDocumentStorage,
  environmentUploadLimitMiB,
  LocalDocumentStorage,
  SupabaseDocumentStorage,
  UnconfiguredDocumentStorage,
} from '../src/projects/document-storage.js';
import { documentRules } from '../src/projects/project-documents.service.js';

const SERVICE_KEY = 'synthetic-service-key';

function fakeFetch(status = 200, body = 'abc') {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = ((url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return Promise.resolve(new Response(body, { status }));
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

describe('Supabase document storage adapter', () => {
  it('uploads to the private bucket with server-side credentials only', async () => {
    const { calls, fetcher } = fakeFetch();
    const storage = new SupabaseDocumentStorage(
      'https://example.supabase.co/',
      SERVICE_KEY,
      'project-documents',
      fetcher,
    );
    await storage.put('uni-1/proj-1/file-1', Buffer.from('%PDF-1'));
    expect(calls[0]?.url).toBe(
      'https://example.supabase.co/storage/v1/object/project-documents/uni-1/proj-1/file-1',
    );
    expect(calls[0]?.url).not.toContain('/public/');
    expect(calls[0]?.init.method).toBe('POST');
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${SERVICE_KEY}`);
    expect(headers['x-upsert']).toBe('false');
  });

  it('downloads bytes, tolerates deleting a missing object and rejects unsafe keys', async () => {
    const download = new SupabaseDocumentStorage(
      'https://example.supabase.co',
      SERVICE_KEY,
      'project-documents',
      fakeFetch(200, 'hello').fetcher,
    );
    expect((await download.get('a/b/c')).toString()).toBe('hello');
    await expect(download.get('../secret')).rejects.toThrow('Invalid');

    const missing = new SupabaseDocumentStorage(
      'https://example.supabase.co',
      SERVICE_KEY,
      'project-documents',
      fakeFetch(404).fetcher,
    );
    await expect(missing.remove('a/b/c')).resolves.toBeUndefined();
    await expect(missing.get('a/b/c')).rejects.toThrow('Storage download failed');
  });

  it('does not leak the service key in errors', async () => {
    const storage = new SupabaseDocumentStorage(
      'https://example.supabase.co',
      SERVICE_KEY,
      'project-documents',
      fakeFetch(500).fetcher,
    );
    await expect(storage.put('a/b/c', Buffer.from('x'))).rejects.toThrow(
      /^((?!synthetic-service-key).)*$/s,
    );
  });
});

describe('document storage selection and environment upload limit', () => {
  it('prefers the local directory, then Supabase, then fails closed', () => {
    expect(createDocumentStorage({ DOCUMENT_STORAGE_DIR: '.' })).toBeInstanceOf(
      LocalDocumentStorage,
    );
    expect(
      createDocumentStorage({
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
      }),
    ).toBeInstanceOf(SupabaseDocumentStorage);
    expect(createDocumentStorage({})).toBeInstanceOf(UnconfiguredDocumentStorage);
    expect(
      createDocumentStorage({ SUPABASE_URL: 'https://example.supabase.co' }),
    ).toBeInstanceOf(UnconfiguredDocumentStorage);
  });

  it('limits hosted uploads to 3 MiB by default and local uploads not at all', () => {
    expect(
      environmentUploadLimitMiB({
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
      }),
    ).toBe(3);
    expect(environmentUploadLimitMiB({ DOCUMENT_STORAGE_DIR: '.' })).toBeNull();
    expect(environmentUploadLimitMiB({})).toBeNull();
    expect(
      environmentUploadLimitMiB({ DOCUMENT_MAX_UPLOAD_MIB: '2' }),
    ).toBe(2);
    expect(
      environmentUploadLimitMiB({ DOCUMENT_MAX_UPLOAD_MIB: 'abc' }),
    ).toBeNull();
  });

  it('uses the smaller of the snapshot limit and the environment limit', () => {
    const settings = { allowedFileTypes: ['PDF'], maxFileSizeMiB: 20 };
    expect(documentRules(settings, 3)).toMatchObject({
      maxFileSizeMiB: 3,
      snapshotMaxFileSizeMiB: 20,
      environmentMaxFileSizeMiB: 3,
    });
    expect(
      documentRules({ ...settings, maxFileSizeMiB: 2 }, 3).maxFileSizeMiB,
    ).toBe(2);
    expect(documentRules(settings).maxFileSizeMiB).toBe(20);
  });
});
