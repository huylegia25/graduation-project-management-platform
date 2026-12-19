import {
  Module,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  AuthenticationGuard,
  AuthenticationModule,
} from '@nestjs/authentication';
import { AuthorizationGuard } from '../authorization/authorization.guard.js';
import { loadAuthConfig } from '../config/auth-config.js';
import { DatabaseModule } from '../database/database.module.js';
import { AuthController } from './auth.controller.js';
import { AUTH_CLOCK, systemClock } from './auth.constants.js';
import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';
import { JwtAuthProvider } from './jwt-auth.provider.js';
import { noStore } from './no-store.middleware.js';
import { PasswordService } from './password/password.service.js';
import { PASSWORD_HASH_PARAMS } from './password/hash-params.js';
import { PrismaRefreshTokenStore } from './refresh-token.store.js';

/**
 * Authentication and authorization (Milestone 2, S3-S4), imported by
 * AppModule. The configuration is read when the module is built, so a missing
 * or weak AUTH_JWT_* value stops startup (fail closed); the persistent store
 * is the only refresh-token store (no in-memory fallback).
 *
 * The two application-wide guards are registered here, in this order, exactly
 * once: AuthenticationGuard (the package's, enabled with globalGuard: false
 * plus this explicit registration so the order is ours) and then
 * AuthorizationGuard (deny-by-default). Routes must not add either guard.
 */
@Module({
  imports: [
    DatabaseModule,
    AuthenticationModule.forRootAsync({
      globalGuard: false,
      useFactory: () => {
        const { accessToken, refreshToken } = loadAuthConfig(process.env);
        return {
          accessToken,
          refreshToken,
          // scrypt N=2^17, r=8, p=1 (approved parameters).
          password: { ...PASSWORD_HASH_PARAMS },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    { provide: APP_GUARD, useExisting: AuthenticationGuard },
    { provide: APP_GUARD, useClass: AuthorizationGuard },
    { provide: AUTH_CLOCK, useValue: systemClock },
    AuthRepository,
    PrismaRefreshTokenStore,
    JwtAuthProvider,
    PasswordService,
    AuthService,
  ],
  exports: [AuthRepository, PasswordService],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(noStore).forRoutes(AuthController);
  }
}
