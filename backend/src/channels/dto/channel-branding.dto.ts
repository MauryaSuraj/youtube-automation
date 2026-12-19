import { IsObject, IsOptional, IsString, Matches } from 'class-validator';

export class ChannelBrandingDto {
  @IsString()
  @IsOptional()
  logoUrl?: string;

  @IsString()
  @IsOptional()
  bannerUrl?: string;

  @Matches(/^#[0-9A-Fa-f]{6}$/)
  @IsOptional()
  primaryColor?: string;

  @Matches(/^#[0-9A-Fa-f]{6}$/)
  @IsOptional()
  secondaryColor?: string;

  @IsObject()
  @IsOptional()
  brandIdentity?: Record<string, unknown>;
}
