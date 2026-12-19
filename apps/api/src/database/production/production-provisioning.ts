import { PasswordHasher } from '@nestjs/authentication';
import { PASSWORD_HASH_PARAMS } from '../../auth/password/hash-params.js';
import { PasswordService } from '../../auth/password/password.service.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import {
  runBootstrapFlow,
  type PromptIo,
} from '../bootstrap/bootstrap-platform-admin.js';
import { createPrismaBootstrapStore } from '../bootstrap/prisma-bootstrap-store.js';
import { createPrismaSeedDatabase } from '../seed/prisma-seed-database.js';
import {
  SeedConflictError,
  seedWorkflowComponentDefinitions,
} from '../seed/seed-workflow-component-definitions.js';
import { WORKFLOW_COMPONENT_DEFINITION_SEEDS } from '../seed/workflow-component-definitions.data.js';

export class ProductionProvisioningError extends Error {}

const PROJECT_REF = /^[a-z0-9]{20}$/;
const POOLER_HOST = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/;

interface Command {
  action: 'catalog' | 'bootstrap-admin';
  mode: 'dry-run' | 'apply';
}

export function parseProductionCommand(args: readonly string[]): Command {
  const [action, flag] = args;
  if (
    (action !== 'catalog' && action !== 'bootstrap-admin') ||
    args.length > 2 ||
    (flag !== undefined && flag !== '--apply')
  ) {
    throw new ProductionProvisioningError(
      'Usage: npm run db:production -- <catalog|bootstrap-admin> [--apply]',
    );
  }
  return { action, mode: flag ? 'apply' : 'dry-run' };
}

function requirePoolerUrl(
  env: NodeJS.ProcessEnv,
  name: 'DIRECT_URL' | 'DATABASE_URL',
  projectRef: string,
  port: '5432' | '6543',
): URL {
  const value = env[name] ?? '';
  const invalid = () =>
    new ProductionProvisioningError(
      `${name} must be a Supabase shared pooler URL for the approved Production project on port ${port}, using the postgres database and no query or fragment.`,
    );
  let url: URL;
  let username: string;
  try {
    url = new URL(value);
    username = decodeURIComponent(url.username);
    decodeURIComponent(url.password);
  } catch {
    throw invalid();
  }
  // Disallow URL parameters that a driver could interpret as connection overrides.
  if (
    (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') ||
    !POOLER_HOST.test(url.hostname) ||
    url.port !== port ||
    url.pathname !== '/postgres' ||
    !url.password ||
    /[\s?#]/.test(value) ||
    !new RegExp(`^[A-Za-z0-9_]+\\.${projectRef}$`).test(username)
  ) {
    throw invalid();
  }
  return url;
}

export function requireProductionTarget(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV !== 'production' || env.VERCEL || env.VERCEL_ENV) {
    throw new ProductionProvisioningError(
      'Use a local operator shell with NODE_ENV=production, outside Vercel.',
    );
  }
  const projectRef = env.PRODUCTION_PROJECT_REF ?? '';
  const developmentRef = env.DEVELOPMENT_PROJECT_REF ?? '';
  if (!PROJECT_REF.test(projectRef) || !PROJECT_REF.test(developmentRef)) {
    throw new ProductionProvisioningError(
      'Set PRODUCTION_PROJECT_REF and DEVELOPMENT_PROJECT_REF to the independently verified project references.',
    );
  }
  if (
    projectRef === developmentRef ||
    projectRef === env.SEED_EXPECTED_PROJECT_REF?.trim()
  ) {
    throw new ProductionProvisioningError(
      'The Production project reference matches a Development project reference.',
    );
  }
  const session = requirePoolerUrl(env, 'DIRECT_URL', projectRef, '5432');
  const runtime = requirePoolerUrl(env, 'DATABASE_URL', projectRef, '6543');
  if (session.hostname !== runtime.hostname) {
    throw new ProductionProvisioningError(
      'The two pooler URLs must use the same Supabase shared pooler host.',
    );
  }
  return {
    projectRef,
    session,
    maskedRef: `${projectRef.slice(0, 4)}...${projectRef.slice(-4)}`,
  };
}

export async function runProductionProvisioning(
  command: Command,
  projectRef: string,
  prisma: PrismaClient,
  io: PromptIo,
  log: (line: string) => void,
): Promise<void> {
  if (command.mode === 'apply') {
    const phrase = `APPLY PRODUCTION ${command.action}`;
    const answer = await io.ask(
      `Verify the project reference in the Supabase Dashboard. Type '${phrase}' followed by a space and the full reference: `,
    );
    if (answer !== `${phrase} ${projectRef}`) {
      throw new ProductionProvisioningError(
        'Production authorization did not match.',
      );
    }
  }

  if (command.action === 'bootstrap-admin') {
    await runBootstrapFlow(
      {
        store: createPrismaBootstrapStore(prisma),
        hasher: new PasswordService(new PasswordHasher(PASSWORD_HASH_PARAMS)),
        io,
        log,
      },
      command.mode,
    );
    return;
  }

  const report = await seedWorkflowComponentDefinitions(
    createPrismaSeedDatabase(prisma),
    WORKFLOW_COMPONENT_DEFINITION_SEEDS,
    command.mode,
  );
  if (report.items.some((item) => item.action === 'conflict')) {
    throw new SeedConflictError(report);
  }
  for (const { key, version, action } of report.items) {
    log(`  ${key} v${version}: ${action}`);
  }
  log(`Rows written: ${report.written}`);
}
