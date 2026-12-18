import { AsyncLocalStorage } from 'node:async_hooks';
import type { RevokeReason } from './auth.constants.js';

const reasons = new AsyncLocalStorage<RevokeReason>();

/**
 * The package calls revokeRefreshTokenFamily() both for a deliberate sign-out
 * and for reuse detection, without telling the store which. The caller that
 * knows runs the package call inside this scope so the right reason is kept as
 * revocation evidence; outside a scope the reason is UNSPECIFIED.
 */
export function withRevokeReason<T>(
  reason: RevokeReason,
  run: () => Promise<T>,
): Promise<T> {
  return reasons.run(reason, run);
}

export function currentRevokeReason(): RevokeReason | undefined {
  return reasons.getStore();
}
