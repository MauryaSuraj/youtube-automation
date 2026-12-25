import { IsArray, IsBoolean, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class ResearchSourceDto {
  @IsString()
  @IsOptional()
  title?: string;

  @IsString()
  @IsOptional()
  url?: string;

  @IsString()
  @IsOptional()
  snippet?: string;
}

export class CreateResearchDto {
  @IsOptional()
  @IsBoolean()
  useYoutubeEvidence?: boolean;

  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  prompt!: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  model?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ResearchSourceDto)
  @IsOptional()
  sources?: ResearchSourceDto[];
}
