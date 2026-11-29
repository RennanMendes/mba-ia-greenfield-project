import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsInt,
  Min,
} from 'class-validator';

export const MAX_PARTS_PER_REQUEST = 100;

export class PresignPartsDto {
  /** Part numbers to sign (1-based, unique, at most 100 per request). */
  @IsInt({ each: true })
  @Min(1, { each: true })
  @ArrayUnique()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PARTS_PER_REQUEST)
  part_numbers: number[];
}
