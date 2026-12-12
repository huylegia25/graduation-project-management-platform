/**
 * Parses a comma-separated list of browser origins (for example FRONTEND_URL).
 * Invalid, wildcard, and non-http(s) entries are dropped, and the dropped
 * count is returned so callers can warn without logging raw values.
 */
export interface ParsedOrigins {
  origins: string[];
  rejected: number;
}

export function parseAllowedOrigins(raw: string | undefined): ParsedOrigins {
  const origins = new Set<string>();
  let rejected = 0;

  for (const entry of (raw ?? '').split(',')) {
    const value = entry.trim();
    if (value === '') {
      continue;
    }

    try {
      const url = new URL(value);
      const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
      if (!isHttp || url.hostname.includes('*')) {
        rejected += 1;
        continue;
      }
      origins.add(url.origin);
    } catch {
      rejected += 1;
    }
  }

  return { origins: [...origins], rejected };
}
