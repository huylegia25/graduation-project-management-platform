import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import type { AuthPrincipal, Role } from '../auth/auth.repository.js';
import {
  AllowWhenPasswordChangeRequired,
  Authenticated,
  PublicRoute,
  Roles,
  ROLES,
} from './authorization.decorators.js';
import { AuthorizationGuard } from './authorization.guard.js';
import { assertInTenant, scopeToUniversity, tenantOf } from './tenant.js';

const UNI_A = '11111111-1111-4111-8111-111111111111';
const UNI_B = '22222222-2222-4222-8222-222222222222';

const principal = (
  role: Role,
  overrides: Partial<AuthPrincipal> = {},
): AuthPrincipal => ({
  id: 'user-1',
  role,
  universityId: role === 'PLATFORM_ADMIN' ? null : UNI_A,
  email: 'u@example.test',
  fullName: 'U',
  mustChangePassword: false,
  sessionId: 's',
  sessionVersion: 1,
  ...overrides,
});

class Plain {
  none(): void {}

  @PublicRoute()
  open(): void {}

  @Authenticated()
  any(): void {}

  @Authenticated()
  @AllowWhenPasswordChangeRequired()
  exempt(): void {}

  @Roles('LECTURER', 'UNIVERSITY_ADMIN')
  staff(): void {}

  @Roles()
  emptyRoles(): void {}

  @Roles('ROOT' as Role)
  unknownRole(): void {}

  @PublicRoute()
  @Roles('STUDENT')
  conflict(): void {}

  @Authenticated()
  @Roles('STUDENT')
  conflict2(): void {}
}

@Authenticated()
class ClassLevel {
  inherited(): void {}

  @Roles('STUDENT')
  override(): void {}
}

const guard = new AuthorizationGuard(new Reflector());
const run = (
  controller: new () => object,
  method: string,
  user: unknown,
  type = 'http',
) => {
  const handler = (controller.prototype as Record<string, () => void>)[method];
  const context = {
    getType: () => type,
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
  return guard.canActivate(context);
};

describe('AuthorizationGuard', () => {
  it('denies routes without a declared policy, even with a valid principal', () => {
    expect(() => run(Plain, 'none', principal('PLATFORM_ADMIN'))).toThrow(
      ForbiddenException,
    );
  });

  it('allows explicit public routes without a principal', () => {
    expect(run(Plain, 'open', undefined)).toBe(true);
  });

  it('refuses a protected route when authentication produced no principal', () => {
    for (const user of [undefined, null, {}, 'admin']) {
      expect(() => run(Plain, 'any', user)).toThrow(UnauthorizedException);
    }
  });

  it('applies an exact role allowlist without hierarchy or admin bypass', () => {
    for (const role of ROLES) {
      const allowed = role === 'LECTURER' || role === 'UNIVERSITY_ADMIN';
      const attempt = () => run(Plain, 'staff', principal(role));
      if (allowed) expect(attempt()).toBe(true);
      else expect(attempt).toThrow(ForbiddenException);
    }
  });

  it('denies empty, unknown and conflicting metadata', () => {
    for (const method of [
      'emptyRoles',
      'unknownRole',
      'conflict',
      'conflict2',
    ]) {
      expect(() => run(Plain, method, principal('STUDENT'))).toThrow(
        ForbiddenException,
      );
    }
  });

  it('denies a principal with an unknown role', () => {
    expect(() => run(Plain, 'staff', principal('ROOT' as Role))).toThrow(
      ForbiddenException,
    );
  });

  it('lets a method policy override the class policy', () => {
    expect(run(ClassLevel, 'inherited', principal('LECTURER'))).toBe(true);
    expect(() => run(ClassLevel, 'override', principal('LECTURER'))).toThrow(
      ForbiddenException,
    );
  });

  it('blocks must_change_password accounts except on exempt routes', () => {
    const restricted = principal('STUDENT', { mustChangePassword: true });
    expect(() => run(Plain, 'any', restricted)).toThrow(ForbiddenException);
    expect(() => run(Plain, 'staff', restricted)).toThrow(ForbiddenException);
    expect(run(Plain, 'exempt', restricted)).toBe(true);
    try {
      run(Plain, 'any', restricted);
    } catch (error) {
      expect((error as { errorCode?: string }).errorCode).toBe(
        'PASSWORD_CHANGE_REQUIRED',
      );
    }
    try {
      run(Plain, 'staff', principal('STUDENT'));
    } catch (error) {
      expect((error as { errorCode?: string }).errorCode).toBeUndefined();
    }
  });

  it('denies non-HTTP contexts', () => {
    expect(() => run(Plain, 'open', undefined, 'rpc')).toThrow(
      ForbiddenException,
    );
  });
});

describe('tenant helpers', () => {
  it('derives the tenant from university-bound principals only', () => {
    for (const role of ['UNIVERSITY_ADMIN', 'LECTURER', 'STUDENT'] as const) {
      expect(tenantOf(principal(role))).toEqual({ universityId: UNI_A });
    }
  });

  it('rejects PLATFORM_ADMIN, missing principals and missing universities', () => {
    for (const subject of [
      principal('PLATFORM_ADMIN'),
      principal('PLATFORM_ADMIN', { universityId: UNI_A }),
      principal('STUDENT', { universityId: null }),
      principal('STUDENT', { universityId: '' }),
      null,
      undefined,
    ]) {
      expect(() => tenantOf(subject)).toThrow(ForbiddenException);
    }
  });

  it('overrides a client-supplied universityId in query filters', () => {
    const tenant = tenantOf(principal('LECTURER'));
    expect(
      scopeToUniversity(tenant, { universityId: UNI_B, status: 'x' }),
    ).toEqual({ universityId: UNI_A, status: 'x' });
    expect(scopeToUniversity(tenant)).toEqual({ universityId: UNI_A });
  });

  it('reports records of other universities as not found', () => {
    const tenant = tenantOf(principal('STUDENT'));
    expect(() => assertInTenant(tenant, { universityId: UNI_B })).toThrow(
      NotFoundException,
    );
    expect(() => assertInTenant(tenant, null)).toThrow(NotFoundException);
    expect(() => assertInTenant(tenant, { universityId: null })).toThrow(
      NotFoundException,
    );
    expect(() => assertInTenant(tenant, { universityId: UNI_A })).not.toThrow();
  });
});
