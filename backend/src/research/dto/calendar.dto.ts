import { IsDateString, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { CalendarStatus } from '@prisma/client';

export class CreateCalendarDto {
  @IsString()
  @MaxLength(200)
  title!: string;

  @IsString()
  @IsOptional()
  ideaId?: string;

  @IsDateString()
  plannedDate!: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  timezone?: string;

  @IsEnum(CalendarStatus)
  @IsOptional()
  status?: CalendarStatus;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  notes?: string;
}
