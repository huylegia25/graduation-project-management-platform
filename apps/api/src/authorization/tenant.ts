import {
  createParamDecorator,
  ForbiddenException,
  NotFoundException,
  type ExecutionContext,
} from '@nestjs/common';
import type { AuthPrincipal } from '../auth/auth.repository.js';

/** The academic tenant of a request, derived only from the authenticated principal. */
export interface TenantContext {
  readonly universityId: string;
}

/**
 * University-bound roles (UNIVERSITY_ADMIN, LECTURER, STUDENT) have exactly one
 * university. PLATFORM_ADMIN has no academic tenant scope by default, so it is
 * rejected here; any platform-level access must be an explicit, separate policy.
 */
export function tenantOf(
  principal: Pick<AuthPrincipal, 'role' | 'universityId'> | null | undefined,
): TenantContext {
  if (
    !principal ||
    principal.role === 'PLATFORM_ADMIN' ||
    typeof principal.universityId !== 'string' ||
    principal.universityId.length === 0
  ) {
    throw new ForbiddenException();
  }
  return { universityId: principal.universityId };
}

/**
 * Adds the tenant condition to a query filter. The tenant always wins: a
 * universityId inside `where` is overwritten, never merged or trusted.
 */
export function scopeToUniversity<T extends object>(
  tenant: TenantContext,
  where?: T,
): T & { universityId: string } {
  return { ...(where ?? ({} as T)), universityId: tenant.universityId };
}

/**
 * Guards a record loaded by id. A record of another university is reported as
 * not found so its existence is not revealed.
 */
export function assertInTenant(
  tenant: TenantContext,
  record: { universityId: string | null } | null | undefined,
): asserts record is { universityId: string } {
  if (!record || record.universityId !== tenant.universityId) {
    throw new NotFoundException();
  }
}

/** Parameter decorator: the id of the authenticated user (for created-by / published-by). */
export const CurrentUserId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthPrincipal }>();
    if (!request.user?.id) {
      throw new ForbiddenException();
    }
    return request.user.id;
  },
);

/** Parameter decorator: the TenantContext of the authenticated principal. */
export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): TenantContext => {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthPrincipal }>();
    return tenantOf(request.user);
  },
);

/** The authenticated user's id, role and tenant (university-bound roles only). */
export interface Actor {
  readonly userId: string;
  readonly role: 'UNIVERSITY_ADMIN' | 'LECTURER' | 'STUDENT';
  readonly tenant: TenantContext;
}

export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Actor => {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthPrincipal }>();
    const tenant = tenantOf(request.user);
    const role = request.user?.role;
    if (!request.user?.id || role === undefined || role === 'PLATFORM_ADMIN') {
      throw new ForbiddenException();
    }
    return { userId: request.user.id, role, tenant };
  },
);
