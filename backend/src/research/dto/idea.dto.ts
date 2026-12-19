import { IsEnum, IsOptional } from 'class-validator';
import { IdeaStatus } from '@prisma/client';

export class UpdateIdeaDto {
  @IsEnum(IdeaStatus)
  @IsOptional()
  status?: IdeaStatus;
}
