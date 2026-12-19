import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { BootstrapError } from '../bootstrap/bootstrap-platform-admin.js';
import { createTerminalPrompt } from '../bootstrap/terminal-prompt.js';
import { DatabaseConfigurationError, resolveSsl } from '../database-ssl.js';
import { SeedConflictError } from '../seed/seed-workflow-component-definitions.js';
import {
  parseProductionCommand,
  ProductionProvisioningError,
  requireProductionTarget,
  runProductionProvisioning,
} from './production-provisioning.js';

async function main(): Promise<void> {
  const command = parseProductionCommand(process.argv.slice(2));
  const target = requireProductionTarget(process.env);
  if (
    (command.mode === 'apply' || command.action === 'bootstrap-admin') &&
    (!process.stdin.isTTY || !process.stdout.isTTY)
  ) {
    throw new ProductionProvisioningError(
      'This command requires an interactive terminal.',
    );
  }
  const connectionString = target.session.href;
  const onError = () => console.error('Production database connection failed.');
  const prisma = new PrismaClient({
    adapter: new PrismaPg(
      {
        connectionString,
        ssl: resolveSsl(connectionString),
        max: 1,
        connectionTimeoutMillis: 10_000,
        allowExitOnIdle: true,
      },
      { onPoolError: onError, onConnectionError: onError },
    ),
  });
  console.log(
    `Production ${command.action} ${command.mode} | project ${target.maskedRef} | ${target.session.host} (session pooler, strict TLS)`,
  );
  const io = createTerminalPrompt();
  try {
    await runProductionProvisioning(
      command,
      target.projectRef,
      prisma,
      io,
      (line) => console.log(line),
    );
  } finally {
    io.close();
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  process.exitCode = 1;
  if (error instanceof SeedConflictError) {
    console.error(error.message);
    for (const { key, version, action, reasons } of error.report.items) {
      console.error(
        `  ${key} v${version}: ${action}${reasons.length ? ` (${reasons.join(', ')})` : ''}`,
      );
    }
  } else if (
    error instanceof ProductionProvisioningError ||
    error instanceof BootstrapError ||
    error instanceof DatabaseConfigurationError
  ) {
    console.error(error.message);
    if (error instanceof BootstrapError && error.rules.length) {
      console.error(error.rules.join(', '));
    }
  } else {
    console.error(
      'Production provisioning failed. Verify the approved database connection and migration status.',
    );
  }
});
