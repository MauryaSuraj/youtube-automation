import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class GenerateImageDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  seed?: number;
}
