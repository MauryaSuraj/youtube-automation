import { IsBoolean, IsObject, IsOptional } from 'class-validator';

export class ChannelSettingsDto {
  @IsObject()
  @IsOptional()
  seoPreferences?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  aiPromptConfig?: Record<string, unknown>;

  @IsBoolean()
  @IsOptional()
  monetizationEnabled?: boolean;
}
