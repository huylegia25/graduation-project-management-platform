import {
  Module,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { loadAuthConfig } from '../config/auth-config.js';
import { DatabaseModule } from '../database/database.module.js';
import { AuthController } from './auth.controller.js';
import { AUTH_CLOCK, systemClock } from './auth.constants.js';
import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';
import { JwtAuthProvider } from './jwt-auth.provider.js';
import { noStore } from './no-store.middleware.js';
import { PasswordService } from './password/password.service.js';
import { PrismaRefreshTokenStore } from './refresh-token.store.js';

/**
 * Authentication (Milestone 2, S3). It is deliberately not imported by
 * AppModule yet: activating it, the application-wide guard and deny-by-default
 * authorization belong to S4. The configuration is read when the module is
 * built, so a missing or weak AUTH_JWT_* value stops startup (fail closed);
 * the persistent store is the only refresh-token store (no in-memory fallback).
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
          password: { logN: 17, r: 8, p: 1 },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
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
