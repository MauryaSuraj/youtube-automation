import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, Equals, IsArray, IsIn, IsString, IsUUID, Matches, ValidateNested } from 'class-validator';
export const FILE_CATEGORIES=['scene-media','character-images','render-outputs'] as const;
export type FileCategory=typeof FILE_CATEGORIES[number];
export class MediaCleanupSelectionDto {
  @IsIn(FILE_CATEGORIES)
  category!:FileCategory;
  @IsUUID()
  id!:string;
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  stamp!:string;
}
export class ExecuteMediaCleanupDto {
  @Equals('DELETE FILES')
  confirmation!:string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({each:true})
  @Type(()=>MediaCleanupSelectionDto)
  selections!:MediaCleanupSelectionDto[];
}
