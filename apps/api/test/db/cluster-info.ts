export const ADMIN_USER = 'gpmp_test_admin';
export const OWNER_USER = 'gpmp_test_owner';
// The cluster listens on loopback only and is destroyed after the run.
export const OWNER_PASSWORD = 'gpmp_test_owner_pw';
export const TEMP_DIR_PREFIX = 'gpmp-pgtest-';
export const TEST_DB_PREFIX = 'gpmp_test_';

export interface ClusterInfo {
  readonly host: '127.0.0.1';
  readonly port: number;
  readonly adminPassword: string;
  readonly dataDir: string;
}
