import { describe, expect, it, vi } from 'vitest';
import {
  BootstrapError,
  CONFIRMATION_PHRASE,
  maskEmail,
  runBootstrapFlow,
  validateIdentity,
  type BootstrapStore,
  type BootstrapTransaction,
  type PromptIo,
} from './bootstrap-platform-admin.js';
import { assertSeedTarget, SeedGuardError } from '../seed/seed-guard.js';

const PASSWORD = 'violet-lantern-orbit-42';

function fakeStore(existing = 0) {
  const created: unknown[] = [];
  const tx: BootstrapTransaction = {
    acquireLock: vi.fn(() => Promise.resolve()),
    countPlatformAdmins: vi.fn(() => Promise.resolve(existing)),
    createPlatformAdmin: vi.fn((admin) => {
      created.push(admin);
      return Promise.resolve('11111111-1111-4111-8111-111111111111');
    }),
  };
  const store: BootstrapStore = {
    countPlatformAdmins: vi.fn(() => Promise.resolve(existing)),
    transaction: (work) => work(tx),
  };
  return { store, tx, created };
}

function io(answers: string[], secrets: string[]): PromptIo {
  return {
    ask: () => Promise.resolve(answers.shift() ?? ''),
    askSecret: () => Promise.resolve(secrets.shift() ?? ''),
    close: () => undefined,
  };
}

const hasher = {
  hash: vi.fn((p: string) => Promise.resolve(`hash:${p.length}`)),
};

function deps(store: BootstrapStore, prompts: PromptIo, lines: string[] = []) {
  return { store, hasher, io: prompts, log: (l: string) => lines.push(l) };
}

describe('bootstrap identity validation', () => {
  it('normalizes the email like login does', () => {
    expect(validateIdentity('  Root@Example.COM ', ' Root Admin ')).toEqual({
      email: 'root@example.com',
      fullName: 'Root Admin',
    });
  });

  it.each(['', 'not-an-email', 'a@b', `${'a'.repeat(250)}@x.io`])(
    'rejects invalid email %#',
    (email) => {
      expect(() => validateIdentity(email, 'Name')).toThrow(BootstrapError);
    },
  );

  it.each(['', '   ', 'x'.repeat(256), 'bad\u0000name'])(
    'rejects invalid full name %#',
    (name) => {
      expect(() => validateIdentity('a@b.io', name)).toThrow(BootstrapError);
    },
  );

  it('masks the email', () => {
    expect(maskEmail('root@example.com')).toBe('r***@example.com');
  });
});

describe('bootstrap flow', () => {
  it('dry run writes nothing and never asks for a password', async () => {
    const { store, tx } = fakeStore();
    const secret = vi.fn();
    const lines: string[] = [];
    const outcome = await runBootstrapFlow(
      deps(
        store,
        { ...io(['root@example.com', 'Root'], []), askSecret: secret },
        lines,
      ),
      'dry-run',
    );
    expect(outcome.action).toBe('would-create');
    expect(secret).not.toHaveBeenCalled();
    expect(tx.createPlatformAdmin).not.toHaveBeenCalled();
    expect(hasher.hash).not.toHaveBeenCalled();
  });

  it('refuses apply without the confirmation phrase', async () => {
    const { store, tx } = fakeStore();
    await expect(
      runBootstrapFlow(
        deps(
          store,
          io(['root@example.com', 'Root', 'yes'], [PASSWORD, PASSWORD]),
        ),
        'apply',
      ),
    ).rejects.toMatchObject({ code: 'NOT_CONFIRMED' });
    expect(tx.createPlatformAdmin).not.toHaveBeenCalled();
  });

  it('rejects mismatching passwords and policy violations', async () => {
    const { store, tx } = fakeStore();
    const answers = () => ['root@example.com', 'Root', CONFIRMATION_PHRASE];
    await expect(
      runBootstrapFlow(
        deps(store, io(answers(), [PASSWORD, `${PASSWORD}x`])),
        'apply',
      ),
    ).rejects.toMatchObject({ code: 'PASSWORD_MISMATCH' });
    await expect(
      runBootstrapFlow(deps(store, io(answers(), ['short', 'short'])), 'apply'),
    ).rejects.toMatchObject({ code: 'PASSWORD_POLICY', rules: ['minLength'] });
    await expect(
      runBootstrapFlow(
        deps(
          store,
          io(
            ['root.admin@example.com', 'Root', CONFIRMATION_PHRASE],
            ['rootadmin-password-1', 'rootadmin-password-1'],
          ),
        ),
        'apply',
      ),
    ).rejects.toMatchObject({ code: 'PASSWORD_POLICY' });
    expect(tx.createPlatformAdmin).not.toHaveBeenCalled();
  });

  it('rejects a raw password beyond the login input limit', async () => {
    const { store } = fakeStore();
    const long = 'a1'.repeat(600);
    await expect(
      runBootstrapFlow(
        deps(
          store,
          io(['root@example.com', 'Root', CONFIRMATION_PHRASE], [long, long]),
        ),
        'apply',
      ),
    ).rejects.toMatchObject({ code: 'PASSWORD_POLICY', rules: ['maxLength'] });
  });

  it('creates under the lock and reports no secrets', async () => {
    const { store, tx, created } = fakeStore();
    const lines: string[] = [];
    const outcome = await runBootstrapFlow(
      deps(
        store,
        io(
          ['Root@Example.com', 'Root', CONFIRMATION_PHRASE],
          [PASSWORD, PASSWORD],
        ),
        lines,
      ),
      'apply',
    );
    expect(outcome.action).toBe('created');
    expect(tx.acquireLock).toHaveBeenCalledOnce();
    expect(created).toEqual([
      {
        email: 'root@example.com',
        fullName: 'Root',
        passwordHash: `hash:${PASSWORD.length}`,
      },
    ]);
    const output = lines.join('\n');
    expect(output).not.toContain(PASSWORD);
    expect(output).not.toContain('root@example.com');
    expect(output).not.toContain('hash:');
  });

  it('refuses when a Platform Administrator exists', async () => {
    const { store, tx } = fakeStore(1);
    await expect(
      runBootstrapFlow(
        deps(
          store,
          io(
            ['root@example.com', 'Root', CONFIRMATION_PHRASE],
            [PASSWORD, PASSWORD],
          ),
        ),
        'apply',
      ),
    ).rejects.toMatchObject({ code: 'ADMIN_EXISTS' });
    expect(tx.createPlatformAdmin).not.toHaveBeenCalled();
  });
});

describe('bootstrap target guard (shared with the seed CLI)', () => {
  const ref = 'abcdefghijklmnopqrst';
  const valid = {
    SEED_EXPECTED_PROJECT_REF: ref,
    DIRECT_URL: `postgresql://postgres.${ref}:pw@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`,
    DATABASE_URL: `postgresql://postgres.${ref}:pw@aws-0-eu-west-1.pooler.supabase.com:6543/postgres`,
  } as NodeJS.ProcessEnv;

  it('accepts the expected Development target', () => {
    expect(assertSeedTarget(valid).maskedRef).not.toContain(ref);
  });

  it.each([
    ['production', { NODE_ENV: 'production' }],
    ['Vercel', { VERCEL: '1' }],
    ['Vercel env', { VERCEL_ENV: 'preview' }],
    [
      'unexpected project',
      { SEED_EXPECTED_PROJECT_REF: 'zzzzzzzzzzzzzzzzzzzz' },
    ],
    ['localhost', { DIRECT_URL: 'postgresql://u:p@localhost:5432/db' }],
    ['missing ref', { SEED_EXPECTED_PROJECT_REF: '' }],
  ])('rejects %s', (_name, override) => {
    expect(() => assertSeedTarget({ ...valid, ...override })).toThrow(
      SeedGuardError,
    );
  });
});
