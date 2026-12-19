import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { AuthRepository, type AuthPrincipal } from './auth.repository.js';
import {
  AUTH_CLOCK,
  OPAQUE_ID_PATTERN,
  systemClock,
  type AuthClock,
} from './auth.constants.js';
import { UUID_PATTERN } from './auth-sql.js';
import { toUnavailable } from './auth-errors.js';

/**
 * Bearer-token authentication. The package verifies signature, algorithm,
 * issuer, audience, typ and expiry; this class then treats the token as no
 * more than a pointer (sub, sid, sv) and decides everything from the database:
 * the session must exist, belong to the subject, carry the current
 * session_version, be unrevoked and unexpired, and the user and university
 * must be active. Role and tenant come from the rows only. A failure to reach
 * the database is a 503, never a pass.
 */
@Injectable()
export class JwtAuthProvider extends JwtBearerProvider<AuthPrincipal> {
  constructor(
    @Inject(AuthRepository) private readonly repository: AuthRepository,
    @Inject(AuthenticationRegistry) registry: AuthenticationRegistry,
    @Optional()
    @Inject(AUTH_CLOCK)
    private readonly clock: AuthClock = systemClock,
  ) {
    super();
    registry.registerProvider(this);
  }

  protected async validate(claims: JwtClaims): Promise<AuthPrincipal | null> {
    const { sub, sid, sv } = claims;
    if (
      typeof sub !== 'string' ||
      !UUID_PATTERN.test(sub) ||
      typeof sid !== 'string' ||
      !OPAQUE_ID_PATTERN.test(sid) ||
      typeof sv !== 'number' ||
      !Number.isSafeInteger(sv) ||
      sv < 1
    ) {
      return null;
    }
    try {
      return await this.repository.loadPrincipal(sid, sub, sv, this.clock());
    } catch (error) {
      throw toUnavailable(error);
    }
  }
}
