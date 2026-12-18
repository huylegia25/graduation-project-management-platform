import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { normalizeEmail } from '../email.js';
import { MAX_RAW_PASSWORD_LENGTH } from '../password/password-policy.js';

const normalizeEmailInput = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeEmail(value) : value;

export class LoginDto {
  @ApiProperty({ example: 'user@example.edu', maxLength: 254 })
  @Transform(normalizeEmailInput)
  @IsString()
  @MinLength(3)
  @MaxLength(254)
  email!: string;

  // The normalized policy length (15-128) is checked by the service; the raw
  // limit is shared with change-password so every accepted password can log in.
  @ApiProperty({ writeOnly: true, maxLength: MAX_RAW_PASSWORD_LENGTH })
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_RAW_PASSWORD_LENGTH)
  password!: string;
}

export class RefreshTokenDto {
  @ApiProperty({
    writeOnly: true,
    description: 'Opaque single-use refresh token.',
  })
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  refreshToken!: string;
}

export class ChangePasswordDto {
  @ApiProperty({ writeOnly: true, maxLength: MAX_RAW_PASSWORD_LENGTH })
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_RAW_PASSWORD_LENGTH)
  currentPassword!: string;

  // Policy (normalized length 15-128, blocklist) is applied by the service so
  // the response lists the violated rule names.
  @ApiProperty({
    writeOnly: true,
    description: 'Normalized (NFKC) length 15-128 code points.',
    maxLength: MAX_RAW_PASSWORD_LENGTH,
  })
  @IsString()
  @MaxLength(MAX_RAW_PASSWORD_LENGTH)
  newPassword!: string;
}

export class AuthenticatedUserDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  email!: string;
  @ApiProperty()
  fullName!: string;
  @ApiProperty({
    enum: ['PLATFORM_ADMIN', 'UNIVERSITY_ADMIN', 'LECTURER', 'STUDENT'],
  })
  role!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  universityId!: string | null;
  @ApiProperty()
  mustChangePassword!: boolean;
}

export class TokenPairDto {
  @ApiProperty()
  accessToken!: string;
  @ApiProperty()
  refreshToken!: string;
  @ApiProperty({ example: 'Bearer' })
  tokenType!: 'Bearer';
  @ApiProperty({ description: 'Seconds until the access token expires.' })
  expiresIn!: number;
}

export class LoginResponseDto extends TokenPairDto {
  @ApiProperty({ type: AuthenticatedUserDto })
  user!: AuthenticatedUserDto;
}
