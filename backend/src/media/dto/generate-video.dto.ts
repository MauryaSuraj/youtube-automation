import { IsIn, IsOptional } from 'class-validator';
import { VIDEO_PRESETS, VideoPreset } from '../video-preset';

export class GenerateVideoDto {
  @IsOptional()
  @IsIn([...VIDEO_PRESETS])
  videoPreset?: VideoPreset;
}
