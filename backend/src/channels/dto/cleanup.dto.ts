import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, Equals, IsArray, IsIn, IsString, IsUUID, Matches, ValidateNested } from 'class-validator';

export const CLEANUP_CATEGORIES = ['research','ideas','calendar','projects','scripts','characters','media','renders'] as const;
export type CleanupCategory = typeof CLEANUP_CATEGORIES[number];

export class CleanupSelectionDto {
  @IsIn(CLEANUP_CATEGORIES)
  category!: CleanupCategory;

  @IsUUID()
  id!: string;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  stamp!: string;
}

export class ExecuteCleanupDto {
  @Equals('DELETE')
  confirmation!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CleanupSelectionDto)
  selections!: CleanupSelectionDto[];
}
