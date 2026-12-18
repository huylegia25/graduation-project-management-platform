import { AsyncLocalStorage } from 'node:async_hooks';

export interface NewSessionGrant {
  userId: string;
  sid: string;
  sv: number;
}

const grants = new AsyncLocalStorage<NewSessionGrant>();

/**
 * The only way a session family can be created. The package saves the first
 * token and every successor through the same saveRefreshToken(), so the store
 * cannot tell them apart from the record alone. The login flow, after it has
 * verified the credentials and revalidated the account, runs tokens.issue()
 * inside this scope; the store creates a missing family only when the record
 * matches the grant. Refresh runs outside any scope, so a successor can never
 * create (or recreate) a family.
 */
export function withNewSession<T>(
  grant: NewSessionGrant,
  run: () => Promise<T>,
): Promise<T> {
  return grants.run(grant, run);
}

export function currentNewSession(): NewSessionGrant | undefined {
  return grants.getStore();
}
