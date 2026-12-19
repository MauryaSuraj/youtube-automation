import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApprovalStatus } from '@prisma/client';

export class ReviewApprovalDto {
  @IsEnum(ApprovalStatus)
  status!: ApprovalStatus;

  @IsString()
  @IsOptional()
  @MaxLength(3000)
  comments?: string;
}
