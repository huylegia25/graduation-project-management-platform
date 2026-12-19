import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export const REVIEW_DECISIONS = [
  'APPROVE',
  'REJECT',
  'REQUEST_REVISION',
] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

/** Technical upper bound for a group (representative included); no policy limit is defined. */
export const MAX_GROUP_MEMBERS = 5;

export const MEMBER_RESPONSES = ['CONFIRM', 'DECLINE'] as const;
export type MemberResponse = (typeof MEMBER_RESPONSES)[number];

export class RespondMembershipDto {
  @ApiProperty({ enum: MEMBER_RESPONSES })
  @IsIn(MEMBER_RESPONSES)
  decision!: MemberResponse;
}

export class WithdrawRegistrationDto {
  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

export class CancelProjectDto {
  @ApiProperty({ maxLength: 2000 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;
}

export class SubmitRegistrationDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  termId!: string;

  @ApiProperty({ maxLength: 255 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title!: string;

  @ApiProperty({ maxLength: 4000 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  description!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Required when the pinned workflow requires a lecturer preference.',
  })
  @IsOptional()
  @IsUUID()
  preferredLecturerId?: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: 4,
    description:
      'Other students of a group registration (the submitter is the representative). Omit for an individual registration.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_GROUP_MEMBERS - 1)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  memberStudentIds?: string[];
}

export class ResubmitRegistrationDto {
  @ApiProperty({ maxLength: 255 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title!: string;

  @ApiProperty({ maxLength: 4000 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  description!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  preferredLecturerId?: string;
}

export class ReviewRegistrationDto {
  @ApiProperty({ enum: REVIEW_DECISIONS })
  @IsIn(REVIEW_DECISIONS)
  decision!: ReviewDecision;

  @ApiPropertyOptional({
    maxLength: 2000,
    description: 'Required for REJECT and REQUEST_REVISION.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  comment?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Supervising lecturer on APPROVE by a university admin; defaults to the preferred lecturer.',
  })
  @IsOptional()
  @IsUUID()
  supervisorId?: string;
}

export class CreateProjectDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  termId!: string;

  @ApiProperty({ maxLength: 255 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title!: string;

  @ApiPropertyOptional({ maxLength: 4000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: MAX_GROUP_MEMBERS,
    format: 'uuid',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_GROUP_MEMBERS)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  studentIds!: string[];

  @ApiProperty({ type: [String], minItems: 1, maxItems: 5 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  supervisorIds!: string[];
}

class ListQueryDto {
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

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  termId?: string;
}

export class RegistrationListQueryDto extends ListQueryDto {
  @ApiPropertyOptional({
    enum: [
      'PENDING',
      'REVISION_REQUESTED',
      'APPROVED',
      'REJECTED',
      'WITHDRAWN',
    ],
  })
  @IsOptional()
  @IsIn(['PENDING', 'REVISION_REQUESTED', 'APPROVED', 'REJECTED', 'WITHDRAWN'])
  status?:
    'PENDING' | 'REVISION_REQUESTED' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
}

export class ProjectListQueryDto extends ListQueryDto {
  @ApiPropertyOptional({
    enum: ['IN_PROGRESS', 'UNDER_REVIEW', 'COMPLETED', 'CANCELLED'],
  })
  @IsOptional()
  @IsIn(['IN_PROGRESS', 'UNDER_REVIEW', 'COMPLETED', 'CANCELLED'])
  status?: 'IN_PROGRESS' | 'UNDER_REVIEW' | 'COMPLETED' | 'CANCELLED';
}
