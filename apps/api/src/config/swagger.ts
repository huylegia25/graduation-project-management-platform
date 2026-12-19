import { createRequire } from 'node:module';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

const require = createRequire(import.meta.url);

/**
 * @nestjs/swagger serves the UI from a directory computed at runtime, which
 * Vercel's file tracing cannot follow, so the assets were missing from the
 * deployed function. These literal require.resolve calls make each required
 * file visible to the tracer so it is packaged with the function.
 */
export function resolveSwaggerUiAssets(): string[] {
  return [
    require.resolve('swagger-ui-dist/swagger-ui.css'),
    require.resolve('swagger-ui-dist/swagger-ui-bundle.js'),
    require.resolve('swagger-ui-dist/swagger-ui-standalone-preset.js'),
    require.resolve('swagger-ui-dist/favicon-16x16.png'),
    require.resolve('swagger-ui-dist/favicon-32x32.png'),
  ];
}

export const SWAGGER_PATH = 'docs';
export const SWAGGER_JSON_PATH = 'docs-json';

/**
 * Decides whether the API documentation is served. Fails closed:
 * - On Vercel the deployment environment decides, and NODE_ENV is ignored
 *   (Preview builds run with NODE_ENV=production): production is always off,
 *   preview and development are on, anything else (including a missing
 *   VERCEL_ENV while VERCEL is set) is off.
 * - Outside Vercel it is on only for NODE_ENV development/test or an explicit
 *   SWAGGER_ENABLED=true opt-in (for example in a local .env file).
 */
export function isSwaggerEnabled(env: NodeJS.ProcessEnv): boolean {
  if (env.VERCEL_ENV !== undefined || env.VERCEL !== undefined) {
    return env.VERCEL_ENV === 'preview' || env.VERCEL_ENV === 'development';
  }
  return (
    env.NODE_ENV === 'development' ||
    env.NODE_ENV === 'test' ||
    env.SWAGGER_ENABLED === 'true'
  );
}

/** Mounts Swagger UI and the OpenAPI JSON under the global prefix when enabled. */
export function setupSwagger(
  app: INestApplication,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!isSwaggerEnabled(env)) {
    return false;
  }

  resolveSwaggerUiAssets();
  const config = new DocumentBuilder()
    .setTitle('Graduation Project Management Platform API')
    .setDescription(
      'REST API of the configurable workflow-based graduation project management platform. ' +
        'Available in Development and Preview only.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  SwaggerModule.setup(
    SWAGGER_PATH,
    app,
    SwaggerModule.createDocument(app, config),
    {
      useGlobalPrefix: true,
      jsonDocumentUrl: SWAGGER_JSON_PATH,
    },
  );
  return true;
}
