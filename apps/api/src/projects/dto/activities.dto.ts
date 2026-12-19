import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export const SUBMISSION_DECISIONS = ['APPROVE', 'REQUEST_REVISION'] as const;
export type SubmissionDecision = (typeof SUBMISSION_DECISIONS)[number];

export class SubmitReportDto {
  @ApiProperty({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  periodNumber!: number;

  @ApiProperty({ maxLength: 10000 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  content!: string;
}

/** Feedback is required when requesting a revision and optional when approving. */
export class ReviewSubmissionDto {
  @ApiProperty({ enum: SUBMISSION_DECISIONS })
  @IsIn(SUBMISSION_DECISIONS)
  decision!: SubmissionDecision;

  @ApiPropertyOptional({ maxLength: 4000 })
  @ValidateIf(
    (o: ReviewSubmissionDto) =>
      o.decision === 'REQUEST_REVISION' || o.feedback !== undefined,
  )
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  feedback?: string;
}

export class RecordEvaluationDto {
  @ApiProperty({
    example: '2026-12-20',
    description: 'Defense date (YYYY-MM-DD).',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  defenseDate!: string;

  @ApiProperty({
    maxLength: 100,
    description:
      'Official result as recorded by the university (free text, no platform grading scale).',
  })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  result!: string;

  @ApiPropertyOptional({ maxLength: 4000 })
  @ValidateIf((o: RecordEvaluationDto) => o.comments !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  comments?: string;
}
