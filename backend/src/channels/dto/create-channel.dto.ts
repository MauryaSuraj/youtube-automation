import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsObject,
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

export class CreateChannelDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsString()
  @IsOptional()
  @MaxLength(120)
  youtubeChannelId?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsString()
  @IsOptional()
  @MaxLength(120)
  niche?: string;

  @IsString()
  @IsOptional()
  @MaxLength(120)
  subNiche?: string;

  @IsString()
  @IsOptional()
  @MaxLength(35)
  language?: string;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  targetAudience?: string;

  @IsString()
  @IsOptional()
  @MaxLength(120)
  contentFormat?: string;

  @IsInt()
  @Min(1)
  @Max(86400)
  @IsOptional()
  defaultVideoDuration?: number;

  @IsString()
  @IsOptional()
  @MaxLength(20)
  preferredAspectRatio?: string;

  @IsString()
  @IsOptional()
  @MaxLength(50)
  publishingFrequency?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  preferredPublishingDays?: string[];

  @IsString()
  @IsOptional()
  @MaxLength(10)
  preferredPublishingTime?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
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

  @IsObject()
  @IsOptional()
  brandIdentity?: Record<string, unknown>;
}
