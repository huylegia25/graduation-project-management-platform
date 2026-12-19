import { isEmail } from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';
import {
  MAX_RAW_PASSWORD_LENGTH,
  checkNewPassword,
  type PasswordRule,
} from '../../auth/password/password-policy.js';

export type BootstrapErrorCode =
  | 'INVALID_INPUT'
  | 'PASSWORD_POLICY'
  | 'PASSWORD_MISMATCH'
  | 'NOT_CONFIRMED'
  | 'NON_INTERACTIVE'
  | 'ABORTED'
  | 'ADMIN_EXISTS'
  | 'EMAIL_TAKEN';

/** Messages are fixed text: they never contain the email, name or password. */
export class BootstrapError extends Error {
  constructor(
    readonly code: BootstrapErrorCode,
    message: string,
    readonly rules: readonly PasswordRule[] = [],
  ) {
    super(message);
    this.name = 'BootstrapError';
  }
}

export const BOOTSTRAP_LOCK_NAME = 'platform_admin_bootstrap';
export const CONFIRMATION_PHRASE = 'CREATE PLATFORM ADMIN';

export interface NewPlatformAdmin {
  readonly email: string;
  readonly fullName: string;
  readonly passwordHash: string;
}

export interface BootstrapTransaction {
  /** Transaction-level advisory lock: released on commit or rollback. */
  acquireLock(): Promise<void>;
  /** Counts every PLATFORM_ADMIN, active or not. */
  countPlatformAdmins(): Promise<number>;
  createPlatformAdmin(admin: NewPlatformAdmin): Promise<string>;
}

export interface BootstrapStore {
  countPlatformAdmins(): Promise<number>;
  transaction<T>(work: (tx: BootstrapTransaction) => Promise<T>): Promise<T>;
}

export interface Hashing {
  hash(password: string): Promise<string>;
}

export interface PromptIo {
  ask(question: string): Promise<string>;
  /** Reads without echoing. */
  askSecret(question: string): Promise<string>;
  close(): void;
}

export interface Identity {
  readonly email: string;
  readonly fullName: string;
}

const MAX_EMAIL_LENGTH = 254;
const MAX_NAME_LENGTH = 255;

export function validateIdentity(rawEmail: string, rawName: string): Identity {
  const email = normalizeEmail(rawEmail);
  if (
    email.length === 0 ||
    email.length > MAX_EMAIL_LENGTH ||
    !isEmail(email)
  ) {
    throw new BootstrapError('INVALID_INPUT', 'The email address is invalid.');
  }
  const fullName = rawName.normalize('NFC').trim();
  if (
    fullName.length === 0 ||
    fullName.length > MAX_NAME_LENGTH ||
    /\p{Cc}/u.test(fullName)
  ) {
    throw new BootstrapError('INVALID_INPUT', 'The full name is invalid.');
  }
  return { email, fullName };
}

export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return at < 1 ? '***' : `${email[0]}***${email.slice(at)}`;
}

export type BootstrapMode = 'dry-run' | 'apply';

export interface BootstrapOutcome {
  readonly action: 'would-create' | 'created' | 'existing-admin';
  readonly userId?: string;
}

const adminExists = () =>
  new BootstrapError(
    'ADMIN_EXISTS',
    'A Platform Administrator already exists.',
  );

/**
 * Creates the first PLATFORM_ADMIN. The password is hashed before the
 * transaction (scrypt never runs while the advisory lock is held); the
 * existence check and the insert then run in one transaction under the lock, so
 * of any number of concurrent attempts at most one creates the account. An
 * inactive PLATFORM_ADMIN also blocks creation.
 */
export async function bootstrapPlatformAdmin(
  deps: { store: BootstrapStore; hasher: Hashing },
  identity: Identity,
  password: string | null,
  mode: BootstrapMode,
): Promise<BootstrapOutcome> {
  if (mode === 'dry-run') {
    const existing = await deps.store.countPlatformAdmins();
    return { action: existing > 0 ? 'existing-admin' : 'would-create' };
  }

  if (password === null) {
    throw new BootstrapError('INVALID_INPUT', 'A password is required.');
  }
  // Same raw-length cap as login, so the accepted password can always sign in.
  const rules: PasswordRule[] =
    password.length > MAX_RAW_PASSWORD_LENGTH
      ? ['maxLength']
      : checkNewPassword(password, identity);
  if (rules.length > 0) {
    throw new BootstrapError(
      'PASSWORD_POLICY',
      'The password does not meet the policy.',
      rules,
    );
  }
  if ((await deps.store.countPlatformAdmins()) > 0) {
    throw adminExists();
  }

  const passwordHash = await deps.hasher.hash(password);
  const userId = await deps.store.transaction(async (tx) => {
    await tx.acquireLock();
    if ((await tx.countPlatformAdmins()) > 0) {
      throw adminExists();
    }
    return tx.createPlatformAdmin({ ...identity, passwordHash });
  });
  return { action: 'created', userId };
}

export interface FlowDeps {
  store: BootstrapStore;
  hasher: Hashing;
  io: PromptIo;
  log: (line: string) => void;
}

/** Interactive flow. Nothing is read from arguments or the environment. */
export async function runBootstrapFlow(
  deps: FlowDeps,
  mode: BootstrapMode,
): Promise<BootstrapOutcome> {
  const email = await deps.io.ask('Platform Administrator email: ');
  const fullName = await deps.io.ask('Full name: ');
  const identity = validateIdentity(email, fullName);

  if (mode === 'dry-run') {
    const outcome = await bootstrapPlatformAdmin(
      deps,
      identity,
      null,
      'dry-run',
    );
    deps.log(
      `Dry run: ${maskEmail(identity.email)} would be created as PLATFORM_ADMIN (university_id NULL, must_change_password true). No data was written.`,
    );
    if (outcome.action === 'existing-admin') {
      deps.log('A Platform Administrator already exists; apply would refuse.');
    }
    return outcome;
  }

  deps.log(
    `Apply: create PLATFORM_ADMIN ${maskEmail(identity.email)} (inactive accounts count as existing).`,
  );
  const phrase = await deps.io.ask(
    `Type "${CONFIRMATION_PHRASE}" to confirm: `,
  );
  if (phrase.trim() !== CONFIRMATION_PHRASE) {
    throw new BootstrapError('NOT_CONFIRMED', 'Confirmation was not given.');
  }
  const password = await deps.io.askSecret('Initial password: ');
  const repeated = await deps.io.askSecret('Repeat password: ');
  if (password !== repeated) {
    throw new BootstrapError(
      'PASSWORD_MISMATCH',
      'The passwords do not match.',
    );
  }

  const outcome = await bootstrapPlatformAdmin(
    deps,
    identity,
    password,
    'apply',
  );
  deps.log(
    `Created PLATFORM_ADMIN ${maskEmail(identity.email)} (id ${outcome.userId}). The password must be changed at first login.`,
  );
  return outcome;
}
