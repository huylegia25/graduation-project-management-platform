import { parseAllowedOrigins } from './allowed-origins.js';

describe('parseAllowedOrigins', () => {
  it('trims entries, accepts a trailing slash, and removes duplicates', () => {
    const result = parseAllowedOrigins(
      ' http://localhost:5173/ , https://app.example.com,https://app.example.com/ ',
    );

    expect(result.origins).toEqual([
      'http://localhost:5173',
      'https://app.example.com',
    ]);
    expect(result.rejected).toBe(0);
  });

  it.each([
    ['wildcard', '*'],
    ['wildcard subdomain', 'https://*.vercel.app'],
    ['non-http scheme', 'ftp://example.com'],
    ['malformed value', 'not-a-url'],
    ['credentials', 'https://user:pass@app.example.com'],
    ['username only', 'https://user@app.example.com'],
    ['path', 'https://app.example.com/path'],
    ['backslash path trick', 'https://app.example.com\\@evil.example'],
    ['query string', 'https://app.example.com?x=1'],
    ['empty query string', 'https://app.example.com/?'],
    ['fragment', 'https://app.example.com#frag'],
    ['missing host', 'https://'],
  ])('rejects %s', (_label, value) => {
    expect(parseAllowedOrigins(`${value},https://ok.example.com`)).toEqual({
      origins: ['https://ok.example.com'],
      rejected: 1,
    });
  });

  it('returns an empty list when nothing is configured', () => {
    expect(parseAllowedOrigins(undefined)).toEqual({
      origins: [],
      rejected: 0,
    });
    expect(parseAllowedOrigins(' , ')).toEqual({ origins: [], rejected: 0 });
  });
});
