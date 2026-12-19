/** Approved scrypt parameters (D-013): N=2^17, r=8, p=1. Shared by the API and the bootstrap CLI. */
export const PASSWORD_HASH_PARAMS = { logN: 17, r: 8, p: 1 } as const;
