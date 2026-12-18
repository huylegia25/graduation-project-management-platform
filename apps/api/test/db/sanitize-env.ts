// Runs before every database test file: real connection settings must never be
// visible to the code under test. Tests set DATABASE_URL themselves, only after
// the isolation guard accepted the harness-owned target.
for (const name of [
  'DATABASE_URL',
  'DIRECT_URL',
  'DATABASE_SSL_CA',
  'SEED_EXPECTED_PROJECT_REF',
  'PGHOST',
  'PGPORT',
  'PGUSER',
  'PGPASSWORD',
  'PGDATABASE',
  'PGSERVICE',
  'PGSSLMODE',
]) {
  delete process.env[name];
}
