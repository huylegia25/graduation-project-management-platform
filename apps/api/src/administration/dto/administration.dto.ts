import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';
import { MAX_RAW_PASSWORD_LENGTH } from '../../auth/password/password-policy.js';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;
const email = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeEmail(value) : value;
const lower = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class PageQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @ApiPropertyOptional({ description: 'Case-insensitive text search.' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: ['active', 'inactive'] })
  @IsOptional()
  @IsIn(['active', 'inactive'])
  status?: 'active' | 'inactive';
}

export class UserListQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['LECTURER', 'STUDENT'] })
  @IsOptional()
  @IsIn(['LECTURER', 'STUDENT'])
  role?: 'LECTURER' | 'STUDENT';
}

export class TermListQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: ['PLANNED', 'ACTIVE', 'CLOSED'] })
  @IsOptional()
  @IsIn(['PLANNED', 'ACTIVE', 'CLOSED'])
  status?: 'PLANNED' | 'ACTIVE' | 'CLOSED';
}

/** Account fields shared by every provisioning request. */
export class NewAccountDto {
  @ApiProperty({ example: 'person@example.edu', maxLength: 254 })
  @Transform(email)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ maxLength: 255 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fullName!: string;

  @ApiProperty({
    writeOnly: true,
    description:
      'Initial password (normalized length 15-128). The user must change it at first sign-in.',
    maxLength: MAX_RAW_PASSWORD_LENGTH,
  })
  @IsString()
  @MaxLength(MAX_RAW_PASSWORD_LENGTH)
  initialPassword!: string;
}

export class CreateUniversityDto {
  @ApiProperty({
    example: 'hcmute',
    description: 'Lower-case code, a-z 0-9 -.',
  })
  @Transform(lower)
  @Matches(/^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/)
  code!: string;

  @ApiProperty({ maxLength: 255 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name!: string;

  @ApiProperty({ type: NewAccountDto })
  @ValidateNested()
  @Type(() => NewAccountDto)
  admin!: NewAccountDto;
}

export class UpdateUniversityDto {
  @ApiProperty({ maxLength: 255 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name!: string;
}

export class CreateUniversityUserDto extends NewAccountDto {
  @ApiProperty({ enum: ['LECTURER', 'STUDENT'] })
  @IsIn(['LECTURER', 'STUDENT'])
  role!: 'LECTURER' | 'STUDENT';
}

export class UpdateUserDto {
  @ApiPropertyOptional({ maxLength: 254 })
  @IsOptional()
  @Transform(email)
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fullName?: string;
}

export class ResetPasswordDto {
  @ApiProperty({
    writeOnly: true,
    description: 'Temporary password; the user must change it at next sign-in.',
    maxLength: MAX_RAW_PASSWORD_LENGTH,
  })
  @IsString()
  @MaxLength(MAX_RAW_PASSWORD_LENGTH)
  newPassword!: string;
}

export class CreateTermDto {
  @ApiProperty({
    example: '2026-hk2',
    description: 'Lower-case code, unique per university.',
  })
  @Transform(lower)
  @Matches(/^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/)
  code!: string;

  @ApiProperty({ maxLength: 255 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name!: string;

  @ApiProperty({ example: '2026-09-01' })
  @Matches(DATE_PATTERN)
  startDate!: string;

  @ApiProperty({ example: '2027-01-15' })
  @Matches(DATE_PATTERN)
  endDate!: string;

  @ApiPropertyOptional({ enum: ['PLANNED', 'ACTIVE', 'CLOSED'] })
  @IsOptional()
  @IsIn(['PLANNED', 'ACTIVE', 'CLOSED'])
  status?: 'PLANNED' | 'ACTIVE' | 'CLOSED';
}

export class UpdateTermDto {
  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DATE_PATTERN)
  startDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DATE_PATTERN)
  endDate?: string;

  @ApiPropertyOptional({ enum: ['PLANNED', 'ACTIVE', 'CLOSED'] })
  @IsOptional()
  @IsIn(['PLANNED', 'ACTIVE', 'CLOSED'])
  status?: 'PLANNED' | 'ACTIVE' | 'CLOSED';
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
