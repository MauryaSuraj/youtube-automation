import { IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';

export class CreateCompetitorDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsUrl({ require_protocol: true })
  @IsOptional()
  youtubeUrl?: string;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  youtubeChannelId?: string;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  niche?: string;

  @IsString()
  @MaxLength(2000)
  @IsOptional()
  notes?: string;
}
