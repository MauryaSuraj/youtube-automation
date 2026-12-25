import {
  IsArray,
  IsInt,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class UpdateSceneDto {
  @IsInt()
  @Min(1)
  @ValidateIf((_object, value) => value !== undefined)
  expectedScriptVersion?: number;

  @IsOptional()
  @IsIn(['still-motion'])
  shotEngine?: 'still-motion';

  @IsString()
  @IsOptional()
  @MaxLength(200)
  sceneTitle?: string;

  @IsInt()
  @Min(1)
  @IsOptional()
  durationSeconds?: number;

  @IsString()
  @IsOptional()
  narration?: string;

  @IsString()
  @IsOptional()
  visualDescription?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  characterIds?: string[];

  @IsOptional()
  dialogues?: unknown[];

  @IsString()
  @IsOptional()
  backgroundDescription?: string;

  @IsString()
  @IsOptional()
  cameraDirection?: string;

  @IsString()
  @IsOptional()
  animationDirection?: string;

  @IsOptional()
  soundEffects?: unknown[];

  @IsString()
  @IsOptional()
  subtitleText?: string;

  @IsString()
  @IsOptional()
  imagePrompt?: string;

  @IsString()
  @IsOptional()
  continuityNotes?: string;
}
