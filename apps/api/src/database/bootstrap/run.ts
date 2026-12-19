import { PasswordHasher } from '@nestjs/authentication';
import { PrismaPg } from '@prisma/adapter-pg';
import { PASSWORD_HASH_PARAMS } from '../../auth/password/hash-params.js';
import { PasswordService } from '../../auth/password/password.service.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import { resolveSsl, stripSslParams } from '../database-ssl.js';
import { assertSeedTarget, SeedGuardError } from '../seed/seed-guard.js';
import {
  BootstrapError,
  runBootstrapFlow,
  type BootstrapMode,
} from './bootstrap-platform-admin.js';
import { createPrismaBootstrapStore } from './prisma-bootstrap-store.js';
import { createTerminalPrompt } from './terminal-prompt.js';

// Manual CLI, run as `node --env-file=.env dist/database/bootstrap/run.js [--apply]`.
// It reuses the seed target guard (Supabase Development only, strict TLS,
// session pooler) and needs no JWT settings. It is never started by the build,
// a deployment, or the application.

function parseArgs(argv: readonly string[]): BootstrapMode {
  if (argv.length === 0) {
    return 'dry-run';
  }
  if (argv.length === 1 && argv[0] === '--apply') {
    return 'apply';
  }
  throw new SeedGuardError('Usage: run.js [--apply]');
}

async function main(): Promise<number> {
  const mode = parseArgs(process.argv.slice(2));
  const target = assertSeedTarget(process.env);

  console.log(
    `Platform Admin bootstrap: ${mode} | target project ${target.maskedRef} | ${target.host}:${target.port} (session pooler, strict TLS)`,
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
  const io = createTerminalPrompt();

  try {
    await runBootstrapFlow(
      {
        store: createPrismaBootstrapStore(prisma),
        hasher: new PasswordService(new PasswordHasher(PASSWORD_HASH_PARAMS)),
        io,
        log: (line) => console.log(line),
      },
      mode,
    );
    return 0;
  } finally {
    io.close();
    await prisma.$disconnect();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof SeedGuardError) {
      console.error(`Bootstrap refused: ${error.message}`);
    } else if (error instanceof BootstrapError) {
      const rules = error.rules.length ? ` (${error.rules.join(', ')})` : '';
      console.error(`Bootstrap refused: ${error.message}${rules}`);
    } else {
      // Only the error class/code is reported: messages can contain connection details.
      const code = (error as { code?: string } | null)?.code ?? 'unknown';
      console.error(
        `Bootstrap failed (${error instanceof Error ? error.name : 'Error'}, code: ${code}).`,
      );
    }
    process.exitCode = 1;
  },
);
