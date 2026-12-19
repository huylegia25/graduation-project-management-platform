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

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  studentId!: string;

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
    enum: ['PENDING', 'REVISION_REQUESTED', 'APPROVED', 'REJECTED'],
  })
  @IsOptional()
  @IsIn(['PENDING', 'REVISION_REQUESTED', 'APPROVED', 'REJECTED'])
  status?: 'PENDING' | 'REVISION_REQUESTED' | 'APPROVED' | 'REJECTED';
}

export class ProjectListQueryDto extends ListQueryDto {
  @ApiPropertyOptional({
    enum: ['IN_PROGRESS', 'UNDER_REVIEW', 'COMPLETED', 'CANCELLED'],
  })
  @IsOptional()
  @IsIn(['IN_PROGRESS', 'UNDER_REVIEW', 'COMPLETED', 'CANCELLED'])
  status?: 'IN_PROGRESS' | 'UNDER_REVIEW' | 'COMPLETED' | 'CANCELLED';
}
