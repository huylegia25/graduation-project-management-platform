import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { normalizeEmail } from '../email.js';

const normalizeEmailInput = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeEmail(value) : value;

export class LoginDto {
  @ApiProperty({ example: 'user@example.edu', maxLength: 254 })
  @Transform(normalizeEmailInput)
  @IsString()
  @MinLength(3)
  @MaxLength(254)
  email!: string;

  // Not length-limited to the policy: a longer value simply fails verification.
  @ApiProperty({ writeOnly: true, maxLength: 256 })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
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
  @ApiProperty({ writeOnly: true, maxLength: 256 })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  currentPassword!: string;

  // Policy (length 15-128, blocklist) is applied by the service so the
  // response lists the violated rule names.
  @ApiProperty({ writeOnly: true, minLength: 15, maxLength: 128 })
  @IsString()
  @MaxLength(1024)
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
