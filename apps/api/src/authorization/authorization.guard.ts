import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CodedForbiddenException, ERROR_CODES } from '../common/error-codes.js';
import type { AuthPrincipal } from '../auth/auth.repository.js';
import {
  ALLOW_PASSWORD_CHANGE_REQUIRED,
  POLICY_AUTHENTICATED,
  POLICY_PUBLIC,
  POLICY_ROLES,
  ROLES,
} from './authorization.decorators.js';

type Policy =
  | { kind: 'public' }
  | { kind: 'authenticated' }
  | { kind: 'roles'; roles: readonly string[] };

/**
 * Deny-by-default authorization. Registered as a global guard after the
 * AuthenticationGuard; it reads only the principal that guard loaded from the
 * database, never a client-supplied value.
 *
 * A method-level policy replaces the class-level one. Within one level exactly
 * one policy kind must be declared; none or several is denied (403).
 */
@Injectable()
export class AuthorizationGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      throw new ForbiddenException();
    }
    const policy =
      this.policyAt(context.getHandler()) ?? this.policyAt(context.getClass());
    if (policy === 'conflict' || policy === undefined) {
      throw new ForbiddenException();
    }
    if (policy.kind === 'public') {
      return true;
    }

    const request = context.switchToHttp().getRequest<{ user?: unknown }>();
    const principal = request.user as AuthPrincipal | null | undefined;
    // Authentication runs first; reaching here without a principal means it
    // did not run, so the request is refused rather than trusted.
    if (!principal || typeof principal !== 'object' || !principal.id) {
      throw new UnauthorizedException();
    }

    if (
      principal.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean | undefined>(
        ALLOW_PASSWORD_CHANGE_REQUIRED,
        [context.getHandler(), context.getClass()],
      )
    ) {
      throw new CodedForbiddenException(ERROR_CODES.PASSWORD_CHANGE_REQUIRED);
    }

    if (policy.kind === 'authenticated') {
      return true;
    }
    if (
      !(ROLES as readonly string[]).includes(principal.role) ||
      !policy.roles.includes(principal.role)
    ) {
      throw new ForbiddenException();
    }
    return true;
  }

  private policyAt(target: Function): Policy | 'conflict' | undefined {
    const isPublic = this.reflector.get<boolean | undefined>(
      POLICY_PUBLIC,
      target,
    );
    const authenticated = this.reflector.get<boolean | undefined>(
      POLICY_AUTHENTICATED,
      target,
    );
    const roles = this.reflector.get<readonly string[] | undefined>(
      POLICY_ROLES,
      target,
    );
    const declared = [isPublic, authenticated, roles].filter(
      (value) => value !== undefined,
    ).length;
    if (declared === 0) {
      return undefined;
    }
    if (declared > 1) {
      return 'conflict';
    }
    if (isPublic === true) {
      return { kind: 'public' };
    }
    if (authenticated === true) {
      return { kind: 'authenticated' };
    }
    if (
      Array.isArray(roles) &&
      roles.length > 0 &&
      roles.every((role) => (ROLES as readonly string[]).includes(role))
    ) {
      return { kind: 'roles', roles };
    }
    // Empty, malformed or false-valued metadata never grants access.
    return 'conflict';
  }
}
