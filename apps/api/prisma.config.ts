import 'dotenv/config';
import { defineConfig } from 'prisma/config';
import { buildMigrationUrl } from './prisma/migration-connection.js';

// The CLI uses DIRECT_URL (Supabase session pooler) with strict TLS; the
// runtime uses DATABASE_URL (transaction pooler) through the driver adapter.
// DIRECT_URL is optional here so that `prisma generate` and `prisma validate`
// work without any database credentials (for example during Vercel builds).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: buildMigrationUrl() as string,
  },
});
