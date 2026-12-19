import { IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';

export class CreateRenderProjectDto {
  @IsUUID()
  scriptId!: string;

  @IsEnum(['landscape', 'portrait', 'preview'])
  @IsOptional()
  format?: 'landscape' | 'portrait' | 'preview';
}
