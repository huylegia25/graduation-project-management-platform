import { ServiceUnavailableException } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { describe, expect, it, vi } from 'vitest';
import { PasswordService } from './password.service.js';
import { checkNewPassword, passwordLength } from './password-policy.js';
import { CapacityError, Semaphore } from './semaphore.js';

describe('checkNewPassword', () => {
  it('accepts a 15 character passphrase without composition rules', () => {
    expect(checkNewPassword('purple tractor sings loudly')).toEqual([]);
    expect(checkNewPassword('a'.repeat(7) + 'b'.repeat(8))).toEqual([]);
  });

  it('enforces 15 to 128 characters after NFKC normalization, counting code points', () => {
    expect(checkNewPassword('x'.repeat(14))).toEqual(['minLength']);
    expect(checkNewPassword('xy'.repeat(7) + 'z')).toEqual([]);
    expect(checkNewPassword('ab'.repeat(65))).toEqual(['maxLength']);
    expect(
      checkNewPassword(
        Array.from({ length: 64 }, (_, i) => `w${i}`)
          .join('')
          .slice(0, 128),
      ),
    ).toEqual([]);
    // Full-width characters normalize to ASCII; an emoji is one code point.
    expect(passwordLength('ＡＢＣ')).toBe(3);
    expect(passwordLength('😀'.repeat(15))).toBe(15);
  });

  it('rejects common and structurally weak passwords', () => {
    expect(checkNewPassword('passwordpassword')).toContain('commonPassword');
    expect(checkNewPassword('Password123456789')).toContain('commonPassword');
    expect(checkNewPassword('abababababababab')).toContain('commonPassword');
    expect(checkNewPassword('abcdefghijklmnopqrst')).toContain(
      'commonPassword',
    );
  });

  it('rejects passwords containing account or application context', () => {
    const context = {
      email: 'nguyenvan.an@hcmute.test',
      fullName: 'Nguyen Van An',
      universityCode: 'hcmute',
    };
    expect(checkNewPassword('my nguyenvan.an secret', context)).toContain(
      'containsAccountInfo',
    );
    expect(checkNewPassword('hcmute forever yes!!', context)).toContain(
      'containsAccountInfo',
    );
    expect(checkNewPassword('purple tractor sings loudly', context)).toEqual(
      [],
    );
  });

  it('never echoes the password in the reported rules', () => {
    const secret = 'my unusual secret phrase 42';
    expect(JSON.stringify(checkNewPassword(secret))).not.toContain('secret');
  });
});

describe('Semaphore', () => {
  const gate = () => {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  };

  it('never runs more than the limit at once and hands slots to waiters', async () => {
    const semaphore = new Semaphore(2, 8, 1_000);
    let running = 0;
    let peak = 0;
    const gates = Array.from({ length: 5 }, gate);
    const tasks = gates.map((g) =>
      semaphore.run(async () => {
        running += 1;
        peak = Math.max(peak, running);
        await g.promise;
        running -= 1;
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(semaphore.running).toBe(2);
    expect(semaphore.waiting).toBe(3);
    gates.forEach((g) => g.release());
    await Promise.all(tasks);
    expect(peak).toBe(2);
    expect(semaphore.running).toBe(0);
  });

  it('rejects when the waiting queue is full', async () => {
    const semaphore = new Semaphore(1, 1, 1_000);
    const g = gate();
    const first = semaphore.run(() => g.promise);
    const second = semaphore.run(() => Promise.resolve());
    await expect(semaphore.run(() => Promise.resolve())).rejects.toBeInstanceOf(
      CapacityError,
    );
    g.release();
    await Promise.all([first, second]);
  });

  it('rejects a waiter that waits longer than the bound and keeps counts consistent', async () => {
    vi.useFakeTimers();
    try {
      const semaphore = new Semaphore(1, 4, 50);
      const g = gate();
      const first = semaphore.run(() => g.promise);
      const waiter = semaphore.run(() => Promise.resolve());
      const rejected = expect(waiter).rejects.toBeInstanceOf(CapacityError);
      await vi.advanceTimersByTimeAsync(60);
      await rejected;
      expect(semaphore.waiting).toBe(0);
      g.release();
      await first;
      expect(semaphore.running).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('releases the slot when a task throws', async () => {
    const semaphore = new Semaphore(1, 1, 1_000);
    await expect(
      semaphore.run(() => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    expect(semaphore.running).toBe(0);
  });
});

describe('PasswordService', () => {
  const hasher = new PasswordHasher({ logN: 10, r: 8, p: 1 });
  const service = (
    options = { concurrency: 2, maxWaiting: 8, maxWaitMs: 5_000 },
  ) => new PasswordService(hasher, options);

  it('hashes with a self-describing scrypt hash and verifies it', async () => {
    const passwords = service();
    const hash = await passwords.hash('correct horse battery staple');
    expect(hash).not.toContain('correct horse');
    expect(await passwords.verify('correct horse battery staple', hash)).toBe(
      true,
    );
    expect(await passwords.verify('another wrong passphrase!', hash)).toBe(
      false,
    );
  });

  it('performs dummy verification and returns false without a hash', async () => {
    const spy = vi.spyOn(hasher, 'verify');
    try {
      const passwords = service();
      expect(await passwords.verify('some password value', null)).toBe(false);
      expect(await passwords.verify('some password value', undefined)).toBe(
        false,
      );
      // The package may delegate internally, so only the service's own calls are checked.
      expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(spy.mock.calls[0][1]).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  it('runs dummy work for oversized passwords instead of hashing them', async () => {
    const spy = vi.spyOn(hasher, 'verify');
    try {
      const passwords = service();
      const hash = await passwords.hash('correct horse battery staple');
      spy.mockClear();
      expect(await passwords.verify('x'.repeat(5_000), hash)).toBe(false);
      expect(spy).toHaveBeenCalled();
      expect(spy.mock.calls[0][0].length).toBeLessThanOrEqual(256);
      expect(spy.mock.calls[0][1]).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  it('limits concurrent hashing to two and rejects overflow with 503', async () => {
    const releases: (() => void)[] = [];
    let running = 0;
    let peak = 0;
    const slow = {
      hash: vi.fn(async () => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise<void>((resolve) => releases.push(resolve));
        running -= 1;
        return 'hash';
      }),
      verify: vi.fn(),
    } as unknown as PasswordHasher;
    const passwords = new PasswordService(slow, {
      concurrency: 2,
      maxWaiting: 1,
      maxWaitMs: 1_000,
    });
    const jobs = [
      passwords.hash('a'),
      passwords.hash('b'),
      passwords.hash('c'),
    ];
    await new Promise((resolve) => setImmediate(resolve));
    expect(passwords.activeOperations).toBe(2);
    await expect(passwords.hash('d')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    let settled = false;
    const all = Promise.all(jobs).then(() => {
      settled = true;
    });
    while (!settled) {
      releases.splice(0).forEach((release) => release());
      await new Promise((resolve) => setImmediate(resolve));
    }
    await all;
    expect(peak).toBe(2);
  });
});
