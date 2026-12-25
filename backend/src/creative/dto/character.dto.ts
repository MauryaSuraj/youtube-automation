import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  IsEnum,
  IsObject,
  IsInt,
  Min,
} from 'class-validator';
import { CharacterStatus } from '@prisma/client';

export class CreateCharacterDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  description!: string;

  @IsEnum(CharacterStatus)
  @IsOptional()
  status?: CharacterStatus;

  @IsString()
  @IsOptional()
  ageDescription?: string;

  @IsString()
  @IsOptional()
  appearance?: string;

  @IsString()
  @IsOptional()
  clothing?: string;

  @IsString()
  @IsOptional()
  hairstyle?: string;

  @IsString()
  @IsOptional()
  skinTone?: string;

  @IsString()
  @IsOptional()
  personality?: string;

  @IsArray()
  @IsOptional()
  expressions?: unknown[];

  @IsArray()
  @IsOptional()
  poses?: unknown[];

  @IsOptional()
  @IsObject()
  profile?: Record<string, unknown>;

  @IsInt()
  @Min(1)
  @IsOptional()
  expectedVersion?: number;

  @IsOptional()
  voiceProfile?: Record<string, unknown>;
}

export class CharacterAssetDto {
  @IsString()
  @MaxLength(30)
  kind!: string;

  @IsString()
  @MaxLength(500)
  relativePath!: string;

  @IsString()
  @MaxLength(100)
  mimeType!: string;

  @IsOptional()
  metadata?: Record<string, unknown>;
}
