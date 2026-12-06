import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsInt,
  IsNotEmpty,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export const MAX_UPLOAD_PARTS = 10000;

export class CompletedPartDto {
  /** Part number (1-based). */
  @IsInt()
  @Min(1)
  part_number: number;

  /** ETag returned by the storage when the part was uploaded. */
  @IsString()
  @IsNotEmpty()
  etag: string;
}

export class CompleteUploadDto {
  /** Every uploaded part with the ETag the storage returned for it. */
  @ValidateNested({ each: true })
  @Type(() => CompletedPartDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_UPLOAD_PARTS)
  parts: CompletedPartDto[];
}
