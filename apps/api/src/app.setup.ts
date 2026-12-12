import { Logger, type INestApplication } from '@nestjs/common';
import { parseAllowedOrigins } from './config/allowed-origins.js';

export const API_PREFIX = 'api/v1';

/** Applies HTTP-level settings shared by the runtime entry point and e2e tests. */
export function configureApp(app: INestApplication): void {
  // Keep the original sample route (GET /) outside the versioned prefix.
  app.setGlobalPrefix(API_PREFIX, { exclude: ['/'] });

  const { origins, rejected } = parseAllowedOrigins(process.env.FRONTEND_URL);
  if (rejected > 0) {
    new Logger('Cors').warn(
      `${rejected} invalid FRONTEND_URL origin(s) were ignored.`,
    );
  }

  // Credentials are not enabled: authentication is not implemented yet.
  app.enableCors({
    origin: origins.length > 0 ? origins : false,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  });
}
