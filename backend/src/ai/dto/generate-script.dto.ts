import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class GenerateScriptDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  topic!: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  model?: string;

  @IsString()
  @IsOptional()
  @MaxLength(3000)
  instructions?: string;
}
