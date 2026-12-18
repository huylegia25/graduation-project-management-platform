import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { resolveSsl, stripSslParams } from '../database-ssl.js';
import {
  assertSeedTarget,
  parseSeedArgs,
  SeedGuardError,
} from './seed-guard.js';
import { createPrismaSeedDatabase } from './prisma-seed-database.js';
import {
  seedWorkflowComponentDefinitions,
  SeedConflictError,
  type SeedReport,
} from './seed-workflow-component-definitions.js';
import { WORKFLOW_COMPONENT_DEFINITION_SEEDS } from './workflow-component-definitions.data.js';

// Manual CLI, run as `node --env-file=.env dist/database/seed/run.js [--apply]`.
// It is never started by the build, a deployment, or the application.

function printReport(report: SeedReport): void {
  for (const item of report.items) {
    const reasons = item.reasons.length ? ` (${item.reasons.join(', ')})` : '';
    console.log(`  ${item.key} v${item.version}: ${item.action}${reasons}`);
  }
  console.log(`Rows written: ${report.written}`);
}

async function main(): Promise<number> {
  const { apply } = parseSeedArgs(process.argv.slice(2));
  const target = assertSeedTarget(process.env);
  const mode = apply ? 'apply' : 'dry-run';

  console.log(
    `Seed mode: ${mode} | target project ${target.maskedRef} | ${target.host}:${target.port} (session pooler, strict TLS)`,
  );

  const onError = (error: NodeJS.ErrnoException) => {
    console.error(`Database client error (code: ${error.code ?? 'unknown'}).`);
  };
  const adapter = new PrismaPg(
    {
      connectionString: stripSslParams(target.connectionString),
      ssl: resolveSsl(target.connectionString),
      max: 1,
      connectionTimeoutMillis: 10_000,
      allowExitOnIdle: true,
    },
    { onPoolError: onError, onConnectionError: onError },
  );
  const prisma = new PrismaClient({ adapter });

  const db = createPrismaSeedDatabase(prisma);

  try {
    const report = await seedWorkflowComponentDefinitions(
      db,
      WORKFLOW_COMPONENT_DEFINITION_SEEDS,
      mode,
    );
    printReport(report);
    return report.items.some((item) => item.action === 'conflict') ? 1 : 0;
  } finally {
    await prisma.$disconnect();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof SeedConflictError) {
      console.error(`${error.message} Transaction rolled back.`);
      printReport(error.report);
    } else if (error instanceof SeedGuardError) {
      console.error(`Seed refused: ${error.message}`);
    } else {
      // Only the error class/code is reported: messages can contain connection details.
      const code = (error as { code?: string } | null)?.code ?? 'unknown';
      console.error(
        `Seed failed (${error instanceof Error ? error.name : 'Error'}, code: ${code}).`,
      );
    }
    process.exitCode = 1;
  },
);
