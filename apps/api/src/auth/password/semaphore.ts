export class CapacityError extends Error {
  constructor() {
    super('Password hashing capacity exhausted.');
    this.name = 'CapacityError';
  }
}

/**
 * Bounds concurrent expensive work (scrypt with N=2^17 uses about 128 MiB per
 * operation). At most `limit` tasks run, at most `maxWaiting` more may wait,
 * and a waiter gives up after `maxWaitMs`; anything beyond is rejected with
 * CapacityError instead of queueing without bound.
 */
export class Semaphore {
  private active = 0;
  private readonly waiters: {
    grant: () => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }[] = [];

  constructor(
    private readonly limit: number,
    private readonly maxWaiting: number,
    private readonly maxWaitMs: number,
  ) {}

  get running(): number {
    return this.active;
  }

  get waiting(): number {
    return this.waiters.length;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await task();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve();
    }
    if (this.waiters.length >= this.maxWaiting) {
      return Promise.reject(new CapacityError());
    }
    return new Promise<void>((resolve, reject) => {
      const waiter = {
        grant: resolve,
        reject,
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) {
            this.waiters.splice(index, 1);
            reject(new CapacityError());
          }
        }, this.maxWaitMs),
      };
      this.waiters.push(waiter);
    });
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next) {
      // The slot is handed over, so `active` stays unchanged.
      clearTimeout(next.timer);
      next.grant();
      return;
    }
    this.active -= 1;
  }
}
