import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '@nestjs/authentication';
import {
  AllowWhenPasswordChangeRequired,
  Authenticated,
  PublicRoute,
} from '../authorization/index.js';
import type { AuthPrincipal } from './auth.repository.js';
import { AuthService, toIdentity } from './auth.service.js';
import {
  AuthenticatedUserDto,
  ChangePasswordDto,
  LoginDto,
  LoginResponseDto,
  RefreshTokenDto,
  TokenPairDto,
} from './dto/auth.dto.js';

/**
 * Thin HTTP layer: validation happens in the global pipe, rules in AuthService.
 * The Cache-Control: no-store header comes from the module's middleware so it
 * also covers parser, validation and guard errors. login, refresh and logout
 * are explicit public routes; every other route declares an authenticated
 * policy and is protected by the application-wide guards.
 */
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @PublicRoute()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in with email and password.' })
  @ApiResponse({ status: 200, type: LoginResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid request body.' })
  @ApiResponse({
    status: 401,
    description: 'Invalid credentials or locked or inactive account (generic).',
  })
  @ApiResponse({ status: 503, description: 'Authentication is unavailable.' })
  login(@Body() body: LoginDto): Promise<LoginResponseDto> {
    return this.auth.login(body.email, body.password);
  }

  @PublicRoute()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Exchange a refresh token for a new token pair (rotation).',
  })
  @ApiResponse({ status: 200, type: TokenPairDto })
  @ApiResponse({
    status: 401,
    description: 'Invalid, expired, revoked or reused refresh token.',
  })
  refresh(@Body() body: RefreshTokenDto): Promise<TokenPairDto> {
    return this.auth.refresh(body.refreshToken);
  }

  @PublicRoute()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Revoke the session of a refresh token (idempotent).',
  })
  @ApiResponse({ status: 204 })
  logout(@Body() body: RefreshTokenDto): Promise<void> {
    return this.auth.logout(body.refreshToken);
  }

  @Post('logout-all')
  @Authenticated()
  @AllowWhenPasswordChangeRequired()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Invalidate every session of the current user.' })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 401 })
  logoutAll(@CurrentUser() principal: AuthPrincipal): Promise<void> {
    return this.auth.logoutAll(principal);
  }

  @Get('me')
  @Authenticated()
  @AllowWhenPasswordChangeRequired()
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'The authenticated identity, loaded from the database.',
  })
  @ApiResponse({ status: 200, type: AuthenticatedUserDto })
  @ApiResponse({ status: 401 })
  me(@CurrentUser() principal: AuthPrincipal): AuthenticatedUserDto {
    return toIdentity(principal);
  }

  @Post('change-password')
  @Authenticated()
  @AllowWhenPasswordChangeRequired()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Change the password. Invalidates every session, including this one; sign in again.',
  })
  @ApiResponse({ status: 204 })
  @ApiResponse({
    status: 400,
    description: 'Invalid body or new password violates the policy.',
  })
  @ApiResponse({ status: 401 })
  @ApiResponse({
    status: 403,
    description: 'Current password incorrect or account locked.',
  })
  changePassword(
    @CurrentUser() principal: AuthPrincipal,
    @Body() body: ChangePasswordDto,
  ): Promise<void> {
    return this.auth.changePassword(
      principal,
      body.currentPassword,
      body.newPassword,
    );
  }
}
