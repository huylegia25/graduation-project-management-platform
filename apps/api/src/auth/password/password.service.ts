import {
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { CapacityError, Semaphore } from './semaphore.js';
import { MAX_PASSWORD_LENGTH, passwordLength } from './password-policy.js';

export const PASSWORD_SERVICE_OPTIONS = Symbol('PASSWORD_SERVICE_OPTIONS');

export interface PasswordServiceOptions {
  /** Concurrent scrypt operations per instance (approved: 2). */
  concurrency: number;
  /** Operations allowed to wait for a slot before new ones are rejected. */
  maxWaiting: number;
  /** Longest a waiting operation is held before it is rejected. */
  maxWaitMs: number;
}

export const DEFAULT_PASSWORD_SERVICE_OPTIONS: PasswordServiceOptions = {
  concurrency: 2,
  maxWaiting: 8,
  maxWaitMs: 5_000,
};

/**
 * Hashing and verification on top of the package PasswordHasher, with a
 * per-instance limit on concurrent expensive operations. When the limit and
 * queue are exhausted the caller gets 503 instead of the process running out
 * of memory. Passwords are never logged, and verification of a missing or
 * oversized credential performs the same dummy work as a real check.
 */
@Injectable()
export class PasswordService {
  private readonly limiter: Semaphore;

  constructor(
    @Inject(PasswordHasher) private readonly hasher: PasswordHasher,
    @Optional()
    @Inject(PASSWORD_SERVICE_OPTIONS)
    options: PasswordServiceOptions = DEFAULT_PASSWORD_SERVICE_OPTIONS,
  ) {
    this.limiter = new Semaphore(
      options.concurrency,
      options.maxWaiting,
      options.maxWaitMs,
    );
  }

  get activeOperations(): number {
    return this.limiter.running;
  }

  hash(password: string): Promise<string> {
    return this.limited(() => this.hasher.hash(password));
  }

  /**
   * Verifies `password` against `encodedHash`. With no hash (unknown account,
   * inactive account, active lockout) a dummy verification runs and the result
   * is always false. Passwords no policy-compliant account could have are also
   * checked against the dummy so no work is skipped for them.
   */
  verify(
    password: string,
    encodedHash: string | null | undefined,
  ): Promise<boolean> {
    const comparable = passwordLength(password) <= MAX_PASSWORD_LENGTH;
    return this.limited(async () => {
      if (!encodedHash || !comparable) {
        await this.hasher.verify(password.slice(0, 256), undefined);
        return false;
      }
      return this.hasher.verify(password, encodedHash);
    });
  }

  private async limited<T>(task: () => Promise<T>): Promise<T> {
    try {
      return await this.limiter.run(task);
    } catch (error) {
      if (error instanceof CapacityError) {
        throw new ServiceUnavailableException();
      }
      throw error;
    }
  }
}
