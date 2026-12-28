import { IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';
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
  @IsIn(['standard','detailed-horror'])
  mode?: 'standard' | 'detailed-horror';

  @IsOptional()
  @IsIn(['english','channel'])
  conceptLanguage?: 'english' | 'channel';

  @IsOptional()
  @IsBoolean()
  useYoutubeEvidence?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  youtubeQuery?:string;

  @IsOptional()
  @IsBoolean()
  incremental?: boolean;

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
