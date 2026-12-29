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

  @ValidateIf((_object,value)=>value!==undefined)
  @IsIn(['static','slow-push','slow-pull','pan-left','pan-right'])
  layeredCamera?: 'static'|'slow-push'|'slow-pull'|'pan-left'|'pan-right';

  @ValidateIf((_object,value)=>value!==undefined)
  @IsIn(['none','fog','rain','dust','uneasy-light','night'])
  layeredAtmosphere?: 'none'|'fog'|'rain'|'dust'|'uneasy-light'|'night';

  @ValidateIf((_object,value)=>value!==undefined)
  @IsIn(['auto','silence','calm','mystery','suspense','fear','chase','sadness','hope'])
  musicMood?: 'auto'|'silence'|'calm'|'mystery'|'suspense'|'fear'|'chase'|'sadness'|'hope';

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
