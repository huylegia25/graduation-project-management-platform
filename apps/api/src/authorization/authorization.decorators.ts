import { applyDecorators, SetMetadata } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import type { Role } from '../auth/auth.repository.js';

export const ROLES = [
  'PLATFORM_ADMIN',
  'UNIVERSITY_ADMIN',
  'LECTURER',
  'STUDENT',
] as const satisfies readonly Role[];

export const POLICY_PUBLIC = 'authorization:public';
export const POLICY_AUTHENTICATED = 'authorization:authenticated';
export const POLICY_ROLES = 'authorization:roles';
export const ALLOW_PASSWORD_CHANGE_REQUIRED =
  'authorization:allowPasswordChangeRequired';

/**
 * Explicitly public route: authentication is skipped and no principal exists.
 * The package's own Public() alone is NOT a policy and is denied.
 */
export const PublicRoute = (): ClassDecorator & MethodDecorator =>
  applyDecorators(Public(), SetMetadata(POLICY_PUBLIC, true));

/** Any authenticated active user, whatever the role. */
export const Authenticated = (): ClassDecorator & MethodDecorator =>
  SetMetadata(POLICY_AUTHENTICATED, true);

/** Exact role allowlist. There is no inheritance and no PLATFORM_ADMIN bypass. */
export const Roles = (...roles: Role[]): ClassDecorator & MethodDecorator =>
  SetMetadata(POLICY_ROLES, roles);

/**
 * Lets an account that must change its password reach this route. Only the
 * routes needed to change the password or leave the session may carry it.
 */
export const AllowWhenPasswordChangeRequired = (): ClassDecorator &
  MethodDecorator => SetMetadata(ALLOW_PASSWORD_CHANGE_REQUIRED, true);
