import { IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf } from 'class-validator';

export class CreateVideoProjectDto {
  @IsOptional()
  @IsIn(['NARRATED_STORY', 'VISUAL_STORY'])
  productionMode?: 'NARRATED_STORY' | 'VISUAL_STORY';

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsUUID()
  ideaId?: string;

  @IsOptional()
  @IsUUID()
  calendarId?: string;

  @IsOptional()
  @IsUUID()
  scriptId?: string;
}

export class AttachProjectScriptDto {
  @IsUUID()
  scriptId!: string;
}

export class UpdateVideoProjectDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsUUID()
  ideaId?: string | null;

  @IsOptional()
  @IsUUID()
  calendarId?: string | null;
}

export class CreateVisualStoryboardDto {
  @IsObject()
  storyboard!: Record<string, unknown>;
}
