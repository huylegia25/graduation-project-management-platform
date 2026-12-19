/**
 * Sign-in is available unless the deployment explicitly sets
 * VITE_AUTH_ENABLED=false (the Production web project while its API has no
 * database). Any other value, or no value, keeps sign-in enabled, so
 * Development and Preview are unaffected. This is a public build-time flag, not
 * a security control: the API enforces authentication itself.
 */
export function isAuthEnabled(): boolean {
  return import.meta.env.VITE_AUTH_ENABLED?.trim().toLowerCase() !== 'false'
}
