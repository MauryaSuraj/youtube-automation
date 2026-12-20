import { WorkflowMode } from '@prisma/client';
import { Equals, IsBoolean, IsEnum, IsOptional } from 'class-validator';

export class StartWorkflowDto {
  @IsOptional()
  @IsEnum(WorkflowMode)
  mode?: WorkflowMode;
}

export class RecoverWorkflowDto {
  @IsBoolean()
  @Equals(true)
  confirmedStopped!: boolean;
}
