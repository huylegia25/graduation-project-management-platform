import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthenticationError, TokenService } from '@nestjs/authentication';
import { randomBytes } from 'node:crypto';
import { ValidationFailedException } from '../common/validation.js';
import { AuthRepository, type AuthPrincipal } from './auth.repository.js';
import { AUTH_CLOCK, systemClock, type AuthClock } from './auth.constants.js';
import { SessionNotCreatableError, toUnavailable } from './auth-errors.js';
import { PasswordService } from './password/password.service.js';
import {
  checkNewPassword,
  normalizePassword,
} from './password/password-policy.js';
import { withRevokeReason } from './revoke-reason.js';
import { withNewSession } from './session-issuance.js';
import type {
  AuthenticatedUserDto,
  LoginResponseDto,
  TokenPairDto,
} from './dto/auth.dto.js';

const BEARER = 'Bearer' as const;

export const toIdentity = (principal: AuthPrincipal): AuthenticatedUserDto => ({
  id: principal.id,
  email: principal.email,
  fullName: principal.fullName,
  role: principal.role,
  universityId: principal.universityId,
  mustChangePassword: principal.mustChangePassword,
});

/**
 * Authentication use cases. Failures that reveal which part of a login was
 * wrong are collapsed into one generic 401; infrastructure failures are 503
 * (see toUnavailable). Tokens, passwords and hashes never reach a log or an
 * exception message.
 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(AuthRepository) private readonly repository: AuthRepository,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(AUTH_CLOCK) private readonly clock: AuthClock = systemClock,
  ) {}

  async login(email: string, password: string): Promise<LoginResponseDto> {
    try {
      const subject = await this.repository.findSubjectByEmail(email);
      const now = this.clock();
      const eligible =
        subject !== null &&
        subject.isActive &&
        subject.universityActive &&
        !(subject.lockedUntil && subject.lockedUntil > now);

      // The expensive verification always runs (against a dummy hash when the
      // account cannot log in) and holds no database lock or transaction.
      const verified = await this.passwords.verify(
        password,
        eligible ? subject.passwordHash : null,
      );
      if (!eligible || !verified) {
        if (eligible) {
          await this.repository.recordFailedLogin(
            subject.id,
            subject.sessionVersion,
            this.clock(),
          );
        }
        throw this.invalidCredentials();
      }

      // Bound to the version the verified hash belongs to; any password
      // change, logout-all or deactivation since then makes this fail.
      const accepted = await this.repository.completeLogin(
        subject.id,
        subject.sessionVersion,
        this.clock(),
      );
      if (!accepted) {
        throw this.invalidCredentials();
      }

      const sid = randomBytes(16).toString('base64url');
      const issued = await withNewSession(
        { userId: subject.id, sid, sv: subject.sessionVersion },
        () =>
          this.tokens.issue(subject.id, {
            claims: { sid, sv: subject.sessionVersion },
            method: 'password',
          }),
      );
      return {
        accessToken: issued.accessToken,
        refreshToken: issued.refreshToken,
        tokenType: BEARER,
        expiresIn: issued.expiresIn,
        user: {
          id: subject.id,
          email: subject.email,
          fullName: subject.fullName,
          role: subject.role,
          universityId: subject.universityId,
          mustChangePassword: subject.mustChangePassword,
        },
      };
    } catch (error) {
      if (error instanceof SessionNotCreatableError) {
        throw this.invalidCredentials();
      }
      throw toUnavailable(error);
    }
  }

  async refresh(refreshToken: string): Promise<TokenPairDto> {
    try {
      // The package reports a lost consumption, reuse, expiry and a revoked
      // family alike, so the family's revoke_reason stays UNSPECIFIED: reuse
      // is never asserted without evidence.
      const pair = await this.tokens.refresh(refreshToken);
      return this.toPair(pair);
    } catch (error) {
      if (error instanceof AuthenticationError) {
        throw new UnauthorizedException();
      }
      throw toUnavailable(error);
    }
  }

  /** Idempotent: an unknown, spent or already revoked token is not an error. */
  async logout(refreshToken: string): Promise<void> {
    try {
      await withRevokeReason('LOGOUT', () => this.tokens.revoke(refreshToken));
    } catch (error) {
      if (error instanceof AuthenticationError) {
        return;
      }
      throw toUnavailable(error);
    }
  }

  async logoutAll(principal: AuthPrincipal): Promise<void> {
    try {
      await withRevokeReason('LOGOUT_ALL', () =>
        this.tokens.revokeAll(principal.id),
      );
    } catch (error) {
      throw toUnavailable(error);
    }
  }

  async changePassword(
    principal: AuthPrincipal,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    try {
      const subject = await this.repository.findSubjectById(principal.id);
      if (
        !subject ||
        !subject.isActive ||
        !subject.universityActive ||
        subject.sessionVersion !== principal.sessionVersion
      ) {
        throw new UnauthorizedException();
      }
      const locked =
        subject.lockedUntil !== null && subject.lockedUntil > this.clock();
      const verified = await this.passwords.verify(
        currentPassword,
        locked ? null : subject.passwordHash,
      );
      if (locked || !verified) {
        if (!locked) {
          await this.repository.recordFailedLogin(
            subject.id,
            subject.sessionVersion,
            this.clock(),
          );
        }
        throw new ForbiddenException();
      }

      const rules = checkNewPassword(newPassword, {
        email: subject.email,
        fullName: subject.fullName,
        universityCode: subject.universityCode,
      });
      if (
        normalizePassword(newPassword) === normalizePassword(currentPassword) &&
        !rules.includes('sameAsCurrent')
      ) {
        rules.push('sameAsCurrent');
      }
      if (rules.length > 0) {
        throw new ValidationFailedException([{ field: 'newPassword', rules }]);
      }

      const hash = await this.passwords.hash(newPassword);
      const outcome = await this.repository.changePassword(
        subject.id,
        principal.sessionId,
        subject.sessionVersion,
        hash,
        this.clock(),
      );
      if (outcome === 'locked') {
        throw new ForbiddenException();
      }
      if (outcome === 'stale') {
        throw new UnauthorizedException();
      }
    } catch (error) {
      throw toUnavailable(error);
    }
  }

  private invalidCredentials(): UnauthorizedException {
    return new UnauthorizedException();
  }

  private toPair(pair: {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  }): TokenPairDto {
    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      tokenType: BEARER,
      expiresIn: pair.expiresIn,
    };
  }
}
