import { parseAllowedOrigins } from './allowed-origins.js';

describe('parseAllowedOrigins', () => {
  it('trims entries, normalizes origins, and removes duplicates', () => {
    const result = parseAllowedOrigins(
      ' http://localhost:5173/ , https://app.example.com/path,https://app.example.com ',
    );

    expect(result.origins).toEqual([
      'http://localhost:5173',
      'https://app.example.com',
    ]);
    expect(result.rejected).toBe(0);
  });

  it('rejects wildcards, non-http schemes, and malformed values', () => {
    const result = parseAllowedOrigins(
      '*,https://*.vercel.app,ftp://example.com,not-a-url,https://ok.example.com',
    );

    expect(result.origins).toEqual(['https://ok.example.com']);
    expect(result.rejected).toBe(4);
  });

  it('returns an empty list when nothing is configured', () => {
    expect(parseAllowedOrigins(undefined)).toEqual({
      origins: [],
      rejected: 0,
    });
    expect(parseAllowedOrigins(' , ')).toEqual({ origins: [], rejected: 0 });
  });
});
