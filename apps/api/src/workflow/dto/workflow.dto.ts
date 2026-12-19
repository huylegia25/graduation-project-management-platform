import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsObject,
  IsOptional,
  Matches,
  ValidateNested,
} from 'class-validator';

export class WorkflowComponentInputDto {
  @ApiProperty({ example: 'PROGRESS_REPORTING' })
  @Matches(/^[A-Z][A-Z0-9_]{0,63}$/)
  key!: string;

  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiProperty({
    required: false,
    nullable: true,
    description:
      'Settings validated against the active catalog definition. Required when enabled.',
  })
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown> | null;
}

export class SaveWorkflowDraftDto {
  @ApiProperty({ type: [WorkflowComponentInputDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => WorkflowComponentInputDto)
  components!: WorkflowComponentInputDto[];
}
