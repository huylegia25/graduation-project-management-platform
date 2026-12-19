import { Logger, type INestApplication } from '@nestjs/common';
import { noStore } from './auth/no-store.middleware.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { createValidationPipe } from './common/validation.js';
import { parseAllowedOrigins } from './config/allowed-origins.js';
import { setupSwagger } from './config/swagger.js';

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

  // Credentials (cookies) stay disabled: bearer tokens travel in the Authorization header.
  app.enableCors({
    origin: origins.length > 0 ? origins : false,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  });

  // Runs before the body parser so even malformed-body errors on the
  // authentication routes are not cacheable.
  app.use(`/${API_PREFIX}/auth`, noStore);

  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());

  // After the prefix is set, so the docs are served under it.
  setupSwagger(app);
}
