import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ChannelStatus } from '@prisma/client';
import { ChannelBrandingDto } from './channel-branding.dto';
import { ChannelSettingsDto } from './channel-settings.dto';

export class UpdateChannelDto {
  @IsString()
  @MaxLength(120)
  @IsOptional()
  name?: string;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  youtubeChannelId?: string;

  @IsString()
  @MaxLength(2000)
  @IsOptional()
  description?: string;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  niche?: string;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  subNiche?: string;

  @IsString()
  @MaxLength(35)
  @IsOptional()
  language?: string;

  @IsString()
  @MaxLength(500)
  @IsOptional()
  targetAudience?: string;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  contentFormat?: string;

  @IsInt()
  @Min(1)
  @Max(86400)
  @IsOptional()
  defaultVideoDuration?: number;

  @IsString()
  @MaxLength(20)
  @IsOptional()
  preferredAspectRatio?: string;

  @IsString()
  @MaxLength(50)
  @IsOptional()
  publishingFrequency?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  preferredPublishingDays?: string[];

  @IsString()
  @MaxLength(10)
  @IsOptional()
  preferredPublishingTime?: string;

  @IsString()
  @MaxLength(100)
  @IsOptional()
  timezone?: string;

  @IsEnum(ChannelStatus)
  @IsOptional()
  status?: ChannelStatus;

  @ValidateNested()
  @Type(() => ChannelSettingsDto)
  @IsOptional()
  settings?: ChannelSettingsDto;

  @ValidateNested()
  @Type(() => ChannelBrandingDto)
  @IsOptional()
  branding?: ChannelBrandingDto;
}
