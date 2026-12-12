/**
 * Parses a comma-separated list of browser origins (for example FRONTEND_URL).
 * Only bare http(s) origins are accepted: entries with credentials, a path,
 * a query string, a fragment, wildcards, or other schemes are dropped. The
 * dropped count is returned so callers can warn without logging raw values.
 */
export interface ParsedOrigins {
  origins: string[];
  rejected: number;
}

function toOrigin(value: string): string | undefined {
  if (value.includes('?') || value.includes('#') || value.includes('*')) {
    return undefined;
  }

  try {
    const url = new URL(value);
    const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
    const hasExtras =
      url.username !== '' || url.password !== '' || url.pathname !== '/';
    return isHttp && !hasExtras && url.hostname !== '' ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

export function parseAllowedOrigins(raw: string | undefined): ParsedOrigins {
  const origins = new Set<string>();
  let rejected = 0;

  for (const entry of (raw ?? '').split(',')) {
    const value = entry.trim();
    if (value === '') {
      continue;
    }

    const origin = toOrigin(value);
    if (origin) {
      origins.add(origin);
    } else {
      rejected += 1;
    }
  }

  return { origins: [...origins], rejected };
}
