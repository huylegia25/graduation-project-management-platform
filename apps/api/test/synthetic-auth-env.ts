// Synthetic, non-secret authentication settings so suites that build AppModule
// (which now imports AuthModule and fails closed without them) can start.
// Tests that exercise missing configuration unset these explicitly.
process.env.AUTH_JWT_SECRET ??=
  'synthetic-test-secret-0123456789-abcdefghijklmnop';
process.env.AUTH_JWT_ISSUER ??= 'https://issuer.test.invalid';
process.env.AUTH_JWT_AUDIENCE ??= 'graduation-api-test';
